import assert from "node:assert/strict";
import { test } from "node:test";
import { beginGenerationSave, claimGenerationWorker, failGenerationJob, generationProgress, initializeGenerationRecovery, latestGenerationJob, startGenerationJob, workerUpdate, type GenerationRecovery } from "../src/lib/apps-script/generation-jobs";
import { AccountOperations } from "../src/lib/apps-script/operation-guard";
import { runRecoverableGeneration } from "../src/lib/apps-script/generation-runner";
import { GeminiError } from "../src/lib/apps-script/ai-client";

delete process.env.MONGODB_URI;
const input = (): GenerationRecovery => ({
  description: "Original complete requirements", references: "Original reference facts", slices: 0,
  checkpoint: { phases: { files: [], chunks: {} } },
});
const app = { title: "Recovered app", files: [
  { name: "Code", type: "SERVER_JS" as const, source: 'function doGet(){return HtmlService.createHtmlOutputFromFile("Index")}' },
  { name: "Index", type: "HTML" as const, source: "<html><body>Complete app</body></html>" },
  { name: "appsscript", type: "JSON" as const, source: "{}" },
] };

test("worker leases isolate owners, survive reconnects and fence stale writers after a process interruption", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const owner = "lease-owner";
  const { job } = await startGenerationJob(owner, "generation");
  await initializeGenerationRecovery(owner, job.id, input());
  const first = await claimGenerationWorker(owner, job.id);
  assert.ok(first);
  assert.equal(await claimGenerationWorker(owner, job.id), undefined);
  assert.equal(await claimGenerationWorker("other-owner", job.id), undefined);
  const publicState = await latestGenerationJob(owner, job.id);
  assert.equal("recovery" in publicState!, false);
  assert.equal("worker" in publicState!, false);
  t.mock.timers.tick(76000);
  const second = await claimGenerationWorker(owner, job.id);
  assert.ok(second);
  assert.notEqual(second.worker, first.worker);
  await assert.rejects(workerUpdate(owner, job.id, first.worker, { message: "late progress" }), /Another worker/);
  await assert.rejects(beginGenerationSave(owner, job.id, undefined, undefined, first.worker), /expired/);
  await failGenerationJob(owner, job.id, 504, "stale failure", "operation_timeout", false, first.worker);
  assert.equal((await latestGenerationJob(owner, job.id))?.state, "running");
  await workerUpdate(owner, job.id, second.worker, { message: "Recovered original build" });
  assert.equal((await latestGenerationJob(owner, job.id))?.message, "Recovered original build");
  await failGenerationJob(owner, job.id, 500, "Test cleanup");
});

test("the worker automatically continues a timed-out slice using its saved source and original inputs", async () => {
  const owner = "automatic-owner";
  const { job } = await startGenerationJob(owner, "generation");
  await initializeGenerationRecovery(owner, job.id, input());
  let attempts = 0;
  const guard = new AccountOperations(20);
  const result = await runRecoverableGeneration(owner, job.id, guard.acquire(owner, "generation"), undefined,
    async (description, references, _id, _base, _confirmed, signal, _progress, checkpoint) => {
      assert.equal(description, "Original complete requirements");
      assert.equal(references, "Original reference facts");
      assert.ok(checkpoint);
      assert.equal(signal?.aborted, false);
      if (attempts++ === 0) {
        checkpoint.state.phases.files.push(app.files[0]);
        checkpoint.state.phases.chunks["file:Index"] = { text: "<html>", responses: 1 };
        await checkpoint.save();
        return new Promise(() => {});
      }
      assert.deepEqual(checkpoint.state.phases.files, [app.files[0]]);
      assert.equal(checkpoint.state.phases.chunks["file:Index"].small, true);
      return app;
    });
  assert.ok(result?.reviewToken, JSON.stringify(await latestGenerationJob(owner, job.id)));
  assert.equal(attempts, 2);
  assert.equal((await latestGenerationJob(owner, job.id))?.state, "completed");
});

test("repeated transient failures stop at the recovery bound and explicitly resume the same immutable checkpoint", async () => {
  const owner = "bounded-owner";
  const { job } = await startGenerationJob(owner, "generation");
  await initializeGenerationRecovery(owner, job.id, input());
  let attempts = 0;
  await runRecoverableGeneration(owner, job.id, undefined, undefined, async () => {
    attempts++;
    throw new DOMException("Provider unavailable", "TimeoutError");
  });
  assert.equal(attempts, 4);
  const failed = await latestGenerationJob(owner, job.id);
  assert.equal(failed?.state, "failed");
  assert.equal(failed?.errorCode, "generation_recoverable");
  const resumed = await startGenerationJob(owner, "generation", job.id, true);
  assert.equal(resumed.job.id, job.id);
  assert.equal(resumed.job.state, "running");
  assert.equal(resumed.created, false);
  const result = await runRecoverableGeneration(owner, job.id, undefined, undefined, async description => {
    assert.equal(description, "Original complete requirements");
    return app;
  });
  assert.ok(result?.reviewToken, JSON.stringify(await latestGenerationJob(owner, job.id)));
});

test("failed guide verification returns diagnostics to recovery without rewriting completed files", async () => {
  const owner = "guide-repair-owner";
  const { job } = await startGenerationJob(owner, "generation");
  await initializeGenerationRecovery(owner, job.id, input());
  let attempts = 0;
  const result = await runRecoverableGeneration(owner, job.id, undefined, undefined,
    async (_description, _references, _project, _base, _confirmed, _signal, _progress, checkpoint) => {
      assert.ok(checkpoint);
      if (attempts++ === 0) {
        checkpoint.state.phases.files = [app.files[0]];
        checkpoint.state.phases.guideSteps = [{ targetSelector: "#missing" }];
        checkpoint.state.phases.chunks.guide = { text: "bad guide", responses: 1 };
        await checkpoint.save();
        throw new Error("We could not repair this app's screenshot instructions: Missing #missing. No app was deployed.");
      }
      assert.deepEqual(checkpoint.state.phases.files, [app.files[0]]);
      assert.equal(checkpoint.state.phases.guideSteps, undefined);
      assert.equal(checkpoint.state.phases.chunks.guide, undefined);
      assert.match(checkpoint.state.phases.lastError!, /Missing #missing/);
      return app;
    });
  assert.ok(result?.reviewToken);
  assert.equal(attempts, 2);
});

test("legacy false new-project save conflicts can resume the original checkpoint, but real updates cannot", async () => {
  for (const updating of [false, true]) {
    const owner = `save-conflict-${updating}`;
    const { job } = await startGenerationJob(owner, "generation");
    const recovery = input();
    recovery.checkpoint.phases.files = [app.files[0]];
    if (updating) { recovery.base = app; recovery.expectedVersion = 1; recovery.baseVersion = 1; }
    await initializeGenerationRecovery(owner, job.id, recovery);
    await failGenerationJob(owner, job.id, 409, "Generation stopped: This project changed in another session or is deploying. Reload its history before generating another version.");
    const status = await latestGenerationJob(owner, job.id);
    assert.equal(status?.errorCode, updating ? undefined : "generation_recoverable");
    const resumed = await startGenerationJob(owner, "generation", job.id, true);
    assert.equal(resumed.job.state, updating ? "failed" : "running");
    if (!updating) {
      const claim = await claimGenerationWorker(owner, job.id);
      assert.deepEqual(claim?.recovery.checkpoint.phases.files, [app.files[0]]);
      assert.equal(claim?.recovery.description, recovery.description);
    }
  }
});

test("daily provider quotas are not blindly retried or treated as recoverable timeouts", async () => {
  const owner = "daily-owner";
  const { job } = await startGenerationJob(owner, "generation");
  await initializeGenerationRecovery(owner, job.id, input());
  let calls = 0;
  await runRecoverableGeneration(owner, job.id, undefined, undefined, async () => {
    calls++; throw new GeminiError(429, 60000, true);
  });
  assert.equal(calls, 1);
  const status = await latestGenerationJob(owner, job.id);
  assert.match(status?.message ?? "", /daily.*quota/);
  assert.equal(status?.errorCode, "generation_recoverable");
});

test("an older timed-out preview can be explicitly salvaged under its original job ID", async () => {
  const owner = "legacy-owner";
  const { job } = await startGenerationJob(owner, "generation");
  const preview = { title: "Legacy app", files: app.files.filter(file => file.type !== "JSON"),
    completedFiles: 2, totalFiles: 3 };
  await generationProgress(owner, job.id, "generating", "Writing last module", preview);
  await failGenerationJob(owner, job.id, 504, "Old fifteen-minute timeout", "operation_timeout");
  const revived = await startGenerationJob(owner, "generation", job.id, true);
  assert.equal(revived.created, true, "The legacy input must be reconstructed from the still-visible original brief");
  assert.equal(revived.job.id, job.id);
  assert.equal(revived.job.state, "running");
  assert.deepEqual(revived.job.preview, preview);
  await failGenerationJob(owner, job.id, 500, "Test cleanup");
});

test("resuming a paused checkpoint cannot overlap another active build for the owner", async () => {
  const owner = "one-active-owner";
  const paused = await startGenerationJob(owner, "generation");
  await initializeGenerationRecovery(owner, paused.job.id, input());
  await failGenerationJob(owner, paused.job.id, 503, "Checkpoint saved", "generation_recoverable");
  const active = await startGenerationJob(owner, "generation");
  const resume = await startGenerationJob(owner, "generation", paused.job.id, true);
  assert.equal(resume.job.id, active.job.id);
  assert.equal(resume.created, false);
  assert.equal((await latestGenerationJob(owner, paused.job.id))?.state, "failed");
  await failGenerationJob(owner, active.job.id, 500, "Test cleanup");
});
