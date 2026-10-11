import { createHash, randomUUID } from "node:crypto";
import { Router, type IRouter } from "express";
import multer from "multer";
import { DeployAppsScriptBody, DeployAppsScriptResponse, GenerateAppsScriptBody, GenerateAppsScriptResponse, GetAppsScriptConfigResponse, PrepareAppsScriptBody, PrepareAppsScriptResponse } from "@workspace/api-zod";
import { ALLOWED_EXTENSIONS, MAX_FILE_COUNT, MAX_FILE_SIZE, OAUTH_SCOPES } from "../lib/apps-script/constants";
import { parseReferenceFiles } from "../lib/apps-script/parse-files";
import { generateApp, generationReferences } from "../lib/apps-script/generate";
import { validateGoogleAccess, deployGeneratedApp } from "../lib/apps-script/deploy";
import { createReviewDraft, validateReviewDraft, consumeReviewDraft } from "../lib/apps-script/review";
import { MAX_DESCRIPTION_CHARACTERS, GENERATION_INPUT_BUDGET, prepareGenerationInput, type PreparedGenerationInput } from "../lib/apps-script/prepare-input";
import { createPreparedRequirements, resolvePreparedRequirements } from "../lib/apps-script/prepared-requirements";
import { claimProjectDeployment, finishProjectDeployment, getOwnedProject, getOwnedVersion, projectDatabase, projectFailure, ProjectError, saveProjectVersion } from "../lib/projects";

const router: IRouter = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_SIZE, files: MAX_FILE_COUNT, fields: 6, fieldSize: 1000000 } });
const active = new Set<string>();
const usage = new Map<string, { count: number; preparations: number; until: number }>();

router.get("/apps-script/config", (_req, res) => {
  res.json(GetAppsScriptConfigResponse.parse({
    googleClientId: process.env.GOOGLE_OAUTH_CLIENT_ID ?? null,
    databaseConfigured: Boolean(process.env.MONGODB_URI),
    claudeReady: Boolean(process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY && process.env.AI_INTEGRATIONS_ANTHROPIC_BASE_URL),
    maxFileCount: MAX_FILE_COUNT, maxFileSizeBytes: MAX_FILE_SIZE,
    allowedExtensions: ALLOWED_EXTENSIONS, oauthScopes: OAUTH_SCOPES,
    maxDescriptionCharacters: MAX_DESCRIPTION_CHARACTERS, inputTokenBudget: GENERATION_INPUT_BUDGET,
  }));
});

router.post(["/apps-script/generate", "/apps-script/prepare"], (req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  upload.array("files", MAX_FILE_COUNT)(req, res, (error) => {
    if (error) {
      res.status(400).json({ error: error instanceof multer.MulterError ? "Upload limit exceeded. Use at most 5 files, up to 10 MB each." : "Invalid upload." });
      return;
    }
    next();
  });
}, async (req, res): Promise<void> => {
  const description = req.body?.description;
  const preparing = req.path.endsWith("/prepare");
  const input = (preparing ? PrepareAppsScriptBody : GenerateAppsScriptBody).safeParse({
    description,
    ...(!preparing ? { preparationToken: req.body?.preparationToken, confirmedDescription: req.body?.confirmedDescription } : {}),
    ...(req.body?.projectId ? { projectId: req.body.projectId } : {}),
    ...(req.body?.baseVersion ? { baseVersion: Number(req.body.baseVersion) } : {}),
    ...(req.body?.expectedVersion ? { expectedVersion: Number(req.body.expectedVersion) } : {}),
  });
  if (!input.success) { res.status(400).json({ error: `Describe your project in 10–${MAX_DESCRIPTION_CHARACTERS.toLocaleString()} characters. Long briefs are condensed automatically before generation.` }); return; }
  if (input.data.description.trim().length < 10) { res.status(400).json({ error: "Describe your project in at least 10 non-blank characters." }); return; }
  const preparationToken = !preparing ? req.body?.preparationToken : undefined;
  const confirmedDescription = !preparing ? req.body?.confirmedDescription : undefined;
  if ((preparationToken === undefined) !== (confirmedDescription === undefined) ||
      (preparationToken !== undefined && Array.isArray(req.files) && req.files.length > 0)) {
    res.status(400).json({ error: "Confirm with both the preparation token and edited requirements, without new reference files. Prepare again if your files changed." }); return;
  }
  const accessToken = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
  if (!accessToken) { res.status(401).json({ error: "Connect your Google account before generating." }); return; }
  if (!process.env.GOOGLE_OAUTH_CLIENT_ID || !process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY || !process.env.AI_INTEGRATIONS_ANTHROPIC_BASE_URL) {
    res.status(502).json({ error: "Google OAuth or Claude is not configured yet." }); return;
  }
  let auth;
  try { auth = await validateGoogleAccess(accessToken); }
  catch { res.status(401).json({ error: "Google authorization is invalid, expired, or missing permissions. Reconnect Google and try again." }); return; }
  const key = createHash("sha256").update(auth.owner).digest("hex");
  const now = Date.now();
  for (const [id, item] of usage) if (item.until < now) usage.delete(id);
  const quota = usage.get(key) ?? { count: 0, preparations: 0, until: now + 3600000 };
  if (active.has(key) || (preparing ? quota.preparations : quota.count) >= 5) { res.status(400).json({ error: `Preparation, generation, or deployment is already running, or this account has reached its hourly ${preparing ? "preparation" : "generation"} limit. Please wait before trying again.` }); return; }
  active.add(key);
  try {
    const persistent = Boolean(process.env.MONGODB_URI);
    if (input.data.projectId && !persistent) throw new ProjectError(503, "Saved project storage is not configured.");
    // Fail before consuming AI credits when Atlas cannot save the resulting app.
    if (persistent) await projectDatabase();
    let base;
    if (input.data.projectId) {
      if (!input.data.baseVersion || !input.data.expectedVersion) throw new ProjectError(400, "Choose a base version and reload the project history before updating.");
      const project = await getOwnedProject(auth.owner, input.data.projectId);
      if (project.latestVersion !== input.data.expectedVersion || project.deployingVersion) throw new ProjectError(409, "This project changed or is deploying. Reload the history before updating.");
      base = await getOwnedVersion(auth.owner, input.data.projectId, input.data.baseVersion);
    } else if (input.data.baseVersion || input.data.expectedVersion) {
      throw new ProjectError(400, "A base version requires a selected project.");
    }
    let confirmedInput: PreparedGenerationInput | undefined;
    if (preparationToken !== undefined) {
      try { confirmedInput = resolvePreparedRequirements(auth.owner, preparationToken, input.data.description, confirmedDescription, Date.now(), input.data); }
      catch (error) { res.status(400).json({ error: error instanceof Error ? error.message : "Invalid requirements preparation." }); return; }
    }
    let references;
    try { references = confirmedInput?.references ?? await parseReferenceFiles(Array.isArray(req.files) ? req.files : []); }
    catch (error) { res.status(400).json({ error: error instanceof Error ? error.message : "Unable to parse uploads." }); return; }
    if (preparing) quota.preparations++;
    else quota.count++;
    usage.set(key, quota);
    if (preparing) {
      const prepared = await prepareGenerationInput(input.data.description, generationReferences(references, base));
      res.json(PrepareAppsScriptResponse.parse(createPreparedRequirements(auth.owner, prepared, Date.now(), input.data)));
      return;
    }
    const projectId = persistent ? (input.data.projectId ?? randomUUID()) : undefined;
    const app = await generateApp(input.data.description, references, projectId, base, confirmedInput);
    const saved = projectId ? await saveProjectVersion(auth.owner, projectId, input.data.description, app, input.data.expectedVersion, input.data.baseVersion) : app;
    res.json(GenerateAppsScriptResponse.parse(createReviewDraft(auth.owner, saved)));
  } catch (error) {
    const storageError = projectFailure(error);
    const message = error instanceof Error ? error.message : "Generation failed.";
    req.log.warn("Apps Script generation failed");
    res.status(storageError?.status ?? 502).json({ error: storageError?.message ?? `Generation failed: ${message}` });
  } finally { active.delete(key); }
});

router.post("/apps-script/deploy", async (req, res): Promise<void> => {
  res.setHeader("Cache-Control", "no-store");
  const input = DeployAppsScriptBody.safeParse(req.body);
  if (!input.success || input.data.approved !== true) {
    res.status(400).json({ error: "Explicit approval of the generated source bundle is required." }); return;
  }
  const accessToken = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
  if (!accessToken) { res.status(401).json({ error: "Connect your Google account before deploying." }); return; }
  let access;
  try { access = await validateGoogleAccess(accessToken); }
  catch { res.status(401).json({ error: "Google authorization is invalid, expired, or missing permissions. Reconnect the same Google account and try again." }); return; }
  const draft = { ...input.data.draft, expiresAt: input.data.draft.expiresAt.toISOString() };
  try { validateReviewDraft(access.owner, draft); }
  catch (error) { res.status(400).json({ error: error instanceof Error ? error.message : "Invalid source review." }); return; }
  const key = createHash("sha256").update(access.owner).digest("hex");
  if (active.has(key)) { res.status(400).json({ error: "Generation or deployment is already running. Please wait." }); return; }
  active.add(key);
  // Consume before any Google write; a failed partial deployment must not silently
  // create duplicate projects when the browser retries.
  let claimed = false;
  let googleSucceeded = false;
  try {
    let existing;
    if (process.env.MONGODB_URI) {
      if (!draft.projectId || !draft.version) throw new ProjectError(400, "Reload a saved version for review before deploying.");
      // The signed IDs are also checked against this owner's persisted snapshot.
      const saved = await getOwnedVersion(access.owner, draft.projectId, draft.version);
      if (JSON.stringify(saved.files) !== JSON.stringify(draft.files) || saved.title !== draft.title) throw new ProjectError(400, "The approved source does not match the saved version.");
      existing = await claimProjectDeployment(access.owner, draft.projectId, draft.version);
      claimed = true;
    }
    consumeReviewDraft(draft);
    const result = await deployGeneratedApp(access.auth, draft, existing);
    googleSucceeded = true;
    if (claimed) {
      try { await finishProjectDeployment(access.owner, draft.projectId!, draft.version!, result); }
      catch {
        req.log.warn("Google deployment succeeded but saving deployment metadata failed");
        res.status(201).json(DeployAppsScriptResponse.parse({ ...result, storageWarning: "Google deployment succeeded, but its status could not be saved. Keep the links below; do not repeat this deployment." }));
        return;
      }
    }
    res.status(201).json(DeployAppsScriptResponse.parse(result));
  } catch (error) {
    if (claimed && !googleSucceeded) await finishProjectDeployment(access.owner, draft.projectId!, draft.version!).catch(() => {});
    req.log.warn("Apps Script deployment failed");
    const storageError = projectFailure(error);
    res.status(storageError?.status ?? 502).json({ error: storageError?.message ?? `${error instanceof Error ? error.message : "Google deployment failed."} Generate a new version before another deployment attempt.` });
  } finally { active.delete(key); }
});

export default router;
