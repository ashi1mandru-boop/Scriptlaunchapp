import { createHash } from "node:crypto";
import { GenerateAppsScriptResponse } from "@workspace/api-zod";
import { getOwnedProject, projectFailure, ProjectError, saveProjectVersion } from "../projects";
import { generateApp } from "./generate";
import { beginGenerationSave, claimGenerationWorker, completeGenerationJob, failGenerationJob, workerUpdate } from "./generation-jobs";
import { accountOperations, OperationError } from "./operation-guard";
import { recoverableGenerationError } from "./phased-generation";
import { createReviewDraft } from "./review";
import { AI_AUTHORIZATION_MESSAGE, recordAiAuthorizationFailure } from "./ai-service-status";
import { GeminiError } from "./ai-client";

const MAX_SLICES = 4;
type Operation = ReturnType<typeof accountOperations.acquire>;

// Polling can reattach a worker after a process restart. Mongo's fenced lease
// prevents two replicas from committing progress or saving the same source.
export async function runRecoverableGeneration(owner: string, id: string, existingOperation?: Operation, warn: () => void = () => {},
  compute: typeof generateApp = generateApp) {
  const claim = await claimGenerationWorker(owner, id);
  if (!claim) return;
  const { worker, recovery } = claim;
  let operation: Operation | undefined = existingOperation;
  let success = false, saved = false;
  const lostLease = new AbortController();
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  try {
    operation ??= accountOperations.acquire(createHash("sha256").update(owner).digest("hex"), "generation");
    heartbeat = setInterval(() => {
      void workerUpdate(owner, id, worker).catch(error => lostLease.abort(error));
    }, 15000);
    heartbeat.unref();
    if (recovery.base && recovery.projectId) {
      const project = await getOwnedProject(owner, recovery.projectId);
      if (project.latestVersion !== recovery.expectedVersion || project.deployingVersion) {
        throw new ProjectError(409, "This project changed while the build was paused. Its saved build checkpoint is preserved; reload project history before updating.");
      }
    }
    let app: Awaited<ReturnType<typeof generateApp>> | undefined;
    while (recovery.slices < MAX_SLICES) {
      lostLease.signal.throwIfAborted();
      recovery.slices++;
      await workerUpdate(owner, id, worker, { recovery: structuredClone(recovery) });
      // Each attempt gets its own object and signal. An abandoned promise cannot
      // mutate a later attempt's checkpoint or write after its deadline.
      const state = structuredClone(recovery.checkpoint);
      try {
        app = await operation.run(async deadline => {
          const signal = AbortSignal.any([deadline, lostLease.signal]);
          let writes = Promise.resolve();
          const save = () => {
            signal.throwIfAborted();
            const snapshot = structuredClone(state);
            writes = writes.then(async () => {
              signal.throwIfAborted();
              await workerUpdate(owner, id, worker, { recovery: { ...recovery, checkpoint: snapshot } });
              recovery.checkpoint = snapshot;
            });
            return writes;
          };
          return compute(recovery.description, recovery.references, recovery.projectId, recovery.base,
            recovery.confirmedInput, signal, async (stage, message, preview) => {
              signal.throwIfAborted();
              await workerUpdate(owner, id, worker, { stage, message, ...(preview ? { preview } : {}) });
            }, { state, save });
        });
        break;
      } catch (error) {
        lostLease.signal.throwIfAborted();
        if (!recoverableGenerationError(error)) throw error;
        recovery.checkpoint.phases.lastError = (error instanceof Error ? error.message : "Phase failed").slice(0, 500);
        if (error instanceof Error && /help|guide|screenshot instructions/i.test(error.message)) {
          delete recovery.checkpoint.phases.guideSteps;
          delete recovery.checkpoint.phases.chunks.guide;
        }
        if (error instanceof Error) {
          if (/invalid or circular HTML include/i.test(error.message)) {
            const include = error.message.match(/include:\s*([A-Za-z][\w-]*)/i)?.[1];
            recovery.checkpoint.phases.files = recovery.checkpoint.phases.files.filter(file => file.name !== "Index" && file.name !== include);
            delete recovery.checkpoint.phases.chunks["file:Index"];
            if (include) delete recovery.checkpoint.phases.chunks[`file:${include}`];
          }
          const fileName = error.message.match(/generated ([A-Za-z][\w-]*) (?:client )?script contains a syntax error/i)?.[1];
          if (fileName) {
            recovery.checkpoint.phases.files = recovery.checkpoint.phases.files.filter(file => file.name !== fileName);
            delete recovery.checkpoint.phases.chunks[`file:${fileName}`];
          }
        }
        // A timeout of the whole slice can interrupt an individual phase before
        // its catch runs. Enable small append-only output for unfinished files.
        for (const [key, chunk] of Object.entries(recovery.checkpoint.phases.chunks)) {
          if (key.startsWith("file:") || key.startsWith("repair:")) chunk.small = true;
        }
        await workerUpdate(owner, id, worker, { recovery: structuredClone(recovery), stage: "recovering",
          message: `Continuing your saved build automatically (${recovery.slices} recovery window${recovery.slices === 1 ? "" : "s"} used). Completed files are kept; unfinished files use smaller sections.` });
        if (recovery.slices === MAX_SLICES || error instanceof Error && "code" in error &&
          ["generation_repair", "generation_source_budget"].includes(String(error.code))) throw error;
      }
    }
    if (!app) throw new OperationError(504, "operation_timeout", "The build needs another recovery window.");
    lostLease.signal.throwIfAborted();
    if (heartbeat) clearInterval(heartbeat);
    await beginGenerationSave(owner, id, recovery.projectId, recovery.projectId ? (recovery.expectedVersion ?? 0) + 1 : undefined, worker);
    const result = recovery.projectId
      ? await saveProjectVersion(owner, recovery.projectId, recovery.description, app, recovery.expectedVersion, recovery.baseVersion)
      : app;
    saved = Boolean(recovery.projectId);
    const draft = GenerateAppsScriptResponse.parse(createReviewDraft(owner, result));
    await completeGenerationJob(owner, id, recovery.projectId ? { projectId: recovery.projectId, version: draft.version } : { draft });
    success = true;
    return draft;
  } catch (error) {
    if (saved || lostLease.signal.aborted) { warn(); return; }
    if (error instanceof OperationError && error.code === "operation_in_progress") {
      // A prior worker may still be winding down in this process. Let its lease
      // expire and the next status poll retry; do not discard the durable input.
      return;
    }
    const failure = projectFailure(error);
    const dailyQuota = error instanceof GeminiError && error.dailyQuota;
    const resumable = recoverableGenerationError(error) || dailyQuota;
    const authFailure = !failure && recordAiAuthorizationFailure(error);
    const message = authFailure ? AI_AUTHORIZATION_MESSAGE : dailyQuota
      ? "Google's daily Antigravity quota was reached. Completed files and your build checkpoint are saved. Resume this build after Google's daily reset; do not recreate the project."
      : resumable
      ? `Generation paused after bounded automatic repair: ${error instanceof Error ? error.message.slice(0, 500) : "The phase could not finish"}. Your build checkpoint and completed files are saved. Resume this build instead of starting over. Nothing has been deployed.`
      : `Generation stopped: ${failure?.message ?? (error instanceof Error ? error.message : "Unknown error")}. Completed work is preserved; nothing has been deployed.`;
    await failGenerationJob(owner, id, failure?.status ?? (authFailure ? 503 : 502), message,
      resumable ? "generation_recoverable" : authFailure ? "ai_authorization_unavailable" : undefined, false, worker);
  } finally {
    if (heartbeat) clearInterval(heartbeat);
    operation?.finish(success || saved);
  }
  return undefined;
}
