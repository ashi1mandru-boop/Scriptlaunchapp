import { createHash, randomUUID } from "node:crypto";
import { Router, type IRouter, type Request, type Response } from "express";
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
import { accountOperations as operations, OperationError } from "../lib/apps-script/operation-guard";
import { aiAuthorizationBackoff, AI_AUTHORIZATION_MESSAGE, recordAiAuthorizationFailure } from "../lib/apps-script/ai-service-status";
import { beginGenerationSave, completeGenerationJob, failGenerationJob, generationProgress, initializeGenerationRecovery, latestGenerationJob, startGenerationJob } from "../lib/apps-script/generation-jobs";
import { runRecoverableGeneration } from "../lib/apps-script/generation-runner";

const router: IRouter = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_SIZE, files: MAX_FILE_COUNT, fields: 6, fieldSize: 1000000 } });
function operationFailure(req: Request, res: Response, error: OperationError) {
  req.log.warn({ failureKind: error.code, retryAfterSeconds: error.retryAfterSeconds }, "Apps Script operation blocked or timed out");
  if (error.retryAfterSeconds) res.setHeader("Retry-After", error.retryAfterSeconds);
  res.status(error.status).json({ error: error.message });
}

router.get("/apps-script/config", (_req, res) => {
  res.json(GetAppsScriptConfigResponse.parse({
    googleClientId: process.env.GOOGLE_OAUTH_CLIENT_ID ?? null,
    databaseConfigured: Boolean(process.env.MONGODB_URI),
    // Legacy wire field retained for existing clients; readiness now means Gemini.
    claudeReady: Boolean(process.env.GEMINI_API_KEY) && aiAuthorizationBackoff() === 0,
    maxFileCount: MAX_FILE_COUNT, maxFileSizeBytes: MAX_FILE_SIZE,
    allowedExtensions: ALLOWED_EXTENSIONS, oauthScopes: OAUTH_SCOPES,
    maxDescriptionCharacters: MAX_DESCRIPTION_CHARACTERS, inputTokenBudget: GENERATION_INPUT_BUDGET,
  }));
});

router.get("/apps-script/jobs", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const token = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
  if (!token) { res.status(401).json({ error: "Connect Google to recover generation status." }); return; }
  let auth;
  try { auth = await validateGoogleAccess(token); }
  catch { res.status(401).json({ error: "Reconnect Google to check your project's status. Reconnecting does not cancel generation." }); return; }
  const id = req.query.jobId;
  if (id !== undefined && (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id))) { res.status(400).json({ error: "Invalid generation ID." }); return; }
  try {
    const job = await latestGenerationJob(auth.owner, id as string | undefined);
    res.json({ job });
    if (job?.state === "running" && job.kind === "generation" && job.stage !== "saving") {
      void runRecoverableGeneration(auth.owner, job.id).catch(() => { req.log.warn("Build recovery will reconnect on the next status check"); });
    }
  }
  catch (error) {
    const failure = projectFailure(error);
    res.status(failure?.status ?? 503).json({ error: failure?.message ?? "Status is temporarily unavailable. Your generation has not been marked as failed. Retry shortly." });
  }
});

router.post(["/apps-script/generate", "/apps-script/prepare", "/apps-script/jobs/generate", "/apps-script/jobs/prepare"], (req, res, next) => {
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
  const background = req.path.includes("/jobs/");
  const input = (preparing ? PrepareAppsScriptBody : GenerateAppsScriptBody).safeParse({
    description,
    ...(req.body?.requestId ? { requestId: req.body.requestId } : {}),
    ...(!preparing ? { preparationToken: req.body?.preparationToken, confirmedDescription: req.body?.confirmedDescription,
      resume: req.body?.resume === true || req.body?.resume === "true" } : {}),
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
   if (!process.env.GOOGLE_OAUTH_CLIENT_ID || !process.env.GEMINI_API_KEY) {
     res.status(502).json({ error: "Google OAuth or Gemini is not configured yet." }); return;
  }
  let auth;
  try { auth = await validateGoogleAccess(accessToken); }
  catch { res.status(401).json({ error: "Google authorization is invalid, expired, or missing permissions. Reconnect Google and try again." }); return; }
  const aiRetryAfter = aiAuthorizationBackoff();
  if (aiRetryAfter) {
    res.setHeader("Retry-After", aiRetryAfter);
    res.status(503).json({ error: AI_AUTHORIZATION_MESSAGE, code: "ai_authorization_unavailable" });
    return;
  }
  const key = createHash("sha256").update(auth.owner).digest("hex");
  let jobId: string | undefined;
  let initialJob: Awaited<ReturnType<typeof startGenerationJob>>["job"] | undefined;
  try {
    if (background) {
      const started = await startGenerationJob(auth.owner, preparing ? "preparation" : "generation", input.data.requestId,
        !preparing && "resume" in input.data && input.data.resume === true);
      if (!started.created) {
        res.status(202).json(started.job);
        if (started.job.state === "running" && started.job.kind === "generation") {
          void runRecoverableGeneration(auth.owner, started.job.id).catch(() => { req.log.warn("Build recovery will reconnect on the next status check"); });
        }
        return;
      }
      jobId = started.job.id;
      initialJob = started.job;
    } else {
      const active = await latestGenerationJob(auth.owner);
      if (active?.state === "running") {
        res.setHeader("Retry-After", "5");
        res.status(409).json({ error: "Your project is still generating. Check generation status for progress and completion.", code: "operation_in_progress" });
        return;
      }
    }
  } catch (error) {
    const failure = projectFailure(error);
    res.status(failure?.status ?? 503).json({ error: failure?.message ?? "Unable to start tracked generation. Your brief is unchanged." });
    return;
  }
  let operation;
  try { operation = operations.acquire(key, preparing ? "preparation" : "generation"); }
  catch (error) {
    if (error instanceof OperationError) {
      if (jobId) await failGenerationJob(auth.owner, jobId, error.status, error.message, error.code);
      operationFailure(req, res, error); return;
    }
    throw error;
  }
   const progress = async (stage: string, message: string, preview?: Parameters<typeof generationProgress>[4]) => {
     if (jobId) await generationProgress(auth.owner, jobId, stage, message, preview);
  };
  const work = async () => {
  let success = false;
  let savedToHistory = false;
  try {
    const result = await operation.run(async (signal) => {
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
        catch (error) { throw new ProjectError(400, error instanceof Error ? error.message : "Invalid requirements preparation."); }
      }
      let references;
      await progress("reading", "Reading your brief and reference files.");
      try { references = confirmedInput?.references ?? await parseReferenceFiles(Array.isArray(req.files) ? req.files : []); }
      catch (error) { throw new ProjectError(400, error instanceof Error ? error.message : "Unable to parse uploads."); }
      signal.throwIfAborted();
      if (preparing) {
        await progress("preparing", "Condensing long requirements while preserving the requested features.");
        const prepared = await prepareGenerationInput(input.data.description, generationReferences(references, base), undefined, signal);
        return { prepared };
      }
      const projectId = persistent ? (input.data.projectId ?? randomUUID()) : undefined;
      if (jobId) {
        await initializeGenerationRecovery(auth.owner, jobId, {
          description: input.data.description, references, projectId, base, confirmedInput,
          expectedVersion: input.data.expectedVersion, baseVersion: input.data.baseVersion,
          // Older jobs saved assembled previews rather than raw execution
          // checkpoints. Reuse their complete modules, but rebuild the Index
          // shell: expanded includes cannot be safely resumed as raw templates.
          checkpoint: { phases: { files: (initialJob?.preview?.files ?? []).filter(file => file.name !== "Index" && file.type !== "JSON")
            .map(file => ({ name: file.name, type: file.type as "HTML" | "SERVER_JS", source: file.source })), chunks: {} } }, slices: 0,
        });
        return { recover: true };
      }
      const app = await generateApp(input.data.description, references, projectId, base, confirmedInput, signal, progress);
      return { app, projectId };
    });
    if ("recover" in result && jobId) {
      const draft = await runRecoverableGeneration(auth.owner, jobId, operation, () => req.log.warn({ jobId }, "Build will reconnect to its saved checkpoint"));
      success = Boolean(draft);
      return;
    }
    if ("prepared" in result && result.prepared) {
      const prepared = PrepareAppsScriptResponse.parse(createPreparedRequirements(auth.owner, result.prepared, Date.now(), input.data));
      if (jobId) {
        await beginGenerationSave(auth.owner, jobId);
        await completeGenerationJob(auth.owner, jobId, { prepared });
      } else res.json(prepared);
      success = true;
      return;
    }
    if (!("app" in result) || !result.app) throw new Error("Generation produced no app.");
    if (jobId) await beginGenerationSave(auth.owner, jobId, result.projectId, result.projectId ? (input.data.expectedVersion ?? 0) + 1 : undefined);
    // The deadline applies to compute only: timed-out work cannot reach this save.
    const saved = result.projectId ? await saveProjectVersion(auth.owner, result.projectId, input.data.description, result.app, input.data.expectedVersion, input.data.baseVersion) : result.app;
    savedToHistory = Boolean(result.projectId);
    if (savedToHistory) success = true;
    const draft = GenerateAppsScriptResponse.parse(createReviewDraft(auth.owner, saved));
    if (jobId) await completeGenerationJob(auth.owner, jobId, result.projectId ? { projectId: result.projectId, version: draft.version } : { draft });
    else res.json(draft);
    success = true;
  } catch (error) {
    if (jobId && savedToHistory) {
      // The durable saving record includes project/version. Polling reconciles
      // an acknowledged source save even if recording its outcome was interrupted.
      req.log.warn({ jobId }, "Project was saved; generation status will reconcile its completion");
      return;
    }
    if (error instanceof OperationError) {
      if (jobId) await failGenerationJob(auth.owner, jobId, error.status, error.message, error.code);
      else operationFailure(req, res, error);
      return;
    }
    const storageError = projectFailure(error);
    const message = error instanceof Error ? error.message : "Generation failed.";
    req.log.warn({ failureKind: error instanceof Error ? error.name : "UnknownError", providerStatus: typeof error === "object" && error && "status" in error && typeof error.status === "number" ? error.status : undefined }, "Apps Script generation failed");
    if (!storageError && recordAiAuthorizationFailure(error)) {
      if (jobId) { await failGenerationJob(auth.owner, jobId, 503, AI_AUTHORIZATION_MESSAGE, "ai_authorization_unavailable"); return; }
      res.setHeader("Retry-After", aiAuthorizationBackoff());
      res.status(503).json({ error: AI_AUTHORIZATION_MESSAGE, code: "ai_authorization_unavailable" });
      return;
    }
    if (jobId) await failGenerationJob(auth.owner, jobId, storageError?.status ?? 502, storageError?.message ?? `Generation failed: ${message}`);
    else res.status(storageError?.status ?? 502).json({ error: storageError?.message ?? `Generation failed: ${message}` });
  } finally { operation.finish(success); }
  };
  if (background && jobId) {
    res.status(202).json(initialJob);
    void work().catch(() => { req.log.warn({ jobId }, "Unable to persist background generation outcome; poll status and project history before retrying"); });
  } else await work();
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
  let operation;
  try { operation = operations.acquire(key, "deployment"); }
  catch (error) { if (error instanceof OperationError) { operationFailure(req, res, error); return; } throw error; }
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
  } finally { operation.finish(googleSucceeded); }
});

export default router;
