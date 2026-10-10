import { createHash } from "node:crypto";
import { Router, type IRouter } from "express";
import multer from "multer";
import { DeployAppsScriptBody, DeployAppsScriptResponse, GenerateAppsScriptBody, GenerateAppsScriptResponse, GetAppsScriptConfigResponse } from "@workspace/api-zod";
import { ALLOWED_EXTENSIONS, MAX_FILE_COUNT, MAX_FILE_SIZE, OAUTH_SCOPES } from "../lib/apps-script/constants";
import { parseReferenceFiles } from "../lib/apps-script/parse-files";
import { generateApp } from "../lib/apps-script/generate";
import { validateGoogleAccess, deployGeneratedApp } from "../lib/apps-script/deploy";
import { createReviewDraft, validateReviewDraft, consumeReviewDraft } from "../lib/apps-script/review";
import { MAX_DESCRIPTION_CHARACTERS, GENERATION_INPUT_BUDGET } from "../lib/apps-script/prepare-input";

const router: IRouter = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_SIZE, files: MAX_FILE_COUNT, fields: 1, fieldSize: 1000000 } });
const active = new Set<string>();
const usage = new Map<string, { count: number; until: number }>();

router.get("/apps-script/config", (_req, res) => {
  res.json(GetAppsScriptConfigResponse.parse({
    googleClientId: process.env.GOOGLE_OAUTH_CLIENT_ID ?? null,
    claudeReady: Boolean(process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY && process.env.AI_INTEGRATIONS_ANTHROPIC_BASE_URL),
    maxFileCount: MAX_FILE_COUNT, maxFileSizeBytes: MAX_FILE_SIZE,
    allowedExtensions: ALLOWED_EXTENSIONS, oauthScopes: OAUTH_SCOPES,
    maxDescriptionCharacters: MAX_DESCRIPTION_CHARACTERS, inputTokenBudget: GENERATION_INPUT_BUDGET,
  }));
});

router.post("/apps-script/generate", (req, res, next) => {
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
  const input = GenerateAppsScriptBody.safeParse({ description: typeof description === "string" ? description.trim() : description });
  if (!input.success) { res.status(400).json({ error: `Describe your project in 10–${MAX_DESCRIPTION_CHARACTERS.toLocaleString()} characters. Long briefs are condensed automatically before generation.` }); return; }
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
  const quota = usage.get(key) ?? { count: 0, until: now + 3600000 };
  if (active.has(key) || quota.count >= 5) { res.status(400).json({ error: "Generation or deployment is already running, or this account has reached its hourly generation limit. Please wait before trying again." }); return; }
  active.add(key);
  try {
    let references;
    try { references = await parseReferenceFiles(Array.isArray(req.files) ? req.files : []); }
    catch (error) { res.status(400).json({ error: error instanceof Error ? error.message : "Unable to parse uploads." }); return; }
    quota.count++;
    usage.set(key, quota);
    const app = await generateApp(input.data.description, references);
    res.json(GenerateAppsScriptResponse.parse(createReviewDraft(auth.owner, app)));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Generation failed.";
    req.log.warn("Apps Script generation failed");
    res.status(502).json({ error: message });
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
  consumeReviewDraft(draft);
  try {
    const result = await deployGeneratedApp(access.auth, draft);
    res.status(201).json(DeployAppsScriptResponse.parse(result));
  } catch (error) {
    req.log.warn("Apps Script deployment failed");
    res.status(502).json({ error: `${error instanceof Error ? error.message : "Google deployment failed."} Generate fresh sources before another deployment attempt.` });
  } finally { active.delete(key); }
});

export default router;
