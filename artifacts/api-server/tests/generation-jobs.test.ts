import assert from "node:assert/strict";
import { after, test } from "node:test";
import { randomUUID } from "node:crypto";
import { createAiClient } from "../src/lib/apps-script/ai-client";
import { google } from "googleapis";
import express from "express";
import router from "../src/routes/apps-script";
import { OAUTH_SCOPES } from "../src/lib/apps-script/constants";
import { beginGenerationSave, failGenerationJob, generationProgress, initializeGenerationRecovery, latestGenerationJob, startGenerationJob } from "../src/lib/apps-script/generation-jobs";

delete process.env.MONGODB_URI;
process.env.GOOGLE_OAUTH_CLIENT_ID = "job-test-client";
process.env.GEMINI_API_KEY = "unit-test-placeholder";
const messages = Object.getPrototypeOf(createAiClient().messages);
const originalCreate = messages.create;
const originalToken = google.auth.OAuth2.prototype.getTokenInfo;
google.auth.OAuth2.prototype.getTokenInfo = (async (token: string) => ({ aud: "job-test-client", sub: token, scopes: OAUTH_SCOPES })) as typeof originalToken;
after(() => { messages.create = originalCreate; google.auth.OAuth2.prototype.getTokenInfo = originalToken; });

test("background routes acknowledge promptly, reconnect without duplicate AI, isolate owners, and retain final outcomes", async () => {
  const app = express();
  app.use((req, _res, next) => { req.log = { warn: () => {} } as typeof req.log; next(); });
  app.use("/api", router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/apps-script/jobs`;
  let release!: () => void;
  let providerCalls = 0;
  messages.create = async () => {
    providerCalls++;
    if (providerCalls === 1) await new Promise<void>(resolve => { release = resolve; });
    return { content: [{ type: "text", text: "not JSON" }], stop_reason: "end_turn" };
  };
  const headers = { Authorization: "Bearer job-owner" };
  const start = (path: string, requestId = randomUUID()) => {
    const body = new FormData();
    body.append("description", "Build a small inventory tool.");
    body.append("requestId", requestId);
    return fetch(url + path, { method: "POST", headers, body });
  };
  const poll = async (id: string) => (await (await fetch(`${url}?jobId=${id}`, { headers })).json()).job;
  try {
    const response = await start("/generate");
    assert.equal(response.status, 202);
    const job = await response.json();
    assert.equal(job.state, "running");
    for (let i = 0; !release && i < 50; i++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.ok(release);
    const reconnected = await start("/generate");
    assert.equal(reconnected.status, 202);
    assert.equal((await reconnected.json()).id, job.id);
    assert.equal(providerCalls, 1);
    assert.equal((await poll(job.id)).state, "running");
    assert.equal((await (await fetch(`${url}?jobId=${job.id}`, { headers: { Authorization: "Bearer other-owner" } })).json()).job, null);
    assert.equal((await fetch(url)).status, 401);
    release();
    let finished;
    for (let i = 0; i < 50; i++) {
      finished = await poll(job.id);
      if (finished.state !== "running") break;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(finished.state, "failed");
    assert.equal(finished.errorStatus, 502);
    assert.match(finished.message, /invalid JSON/);
    assert.equal((await poll(job.id)).state, "failed", "Connection loss must not discard a finished outcome");
    const duplicate = await start("/generate", job.id);
    assert.equal((await duplicate.json()).id, job.id);
    assert.equal(providerCalls, 12, "Replaying a terminal request ID must not re-run its bounded JSON repair/recovery attempts");
    const preparedResponse = await start("/prepare");
    const preparation = await preparedResponse.json();
    let ready;
    for (let i = 0; i < 50; i++) {
      ready = await poll(preparation.id);
      if (ready.state !== "running") break;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(ready.state, "completed");
    assert.equal(ready.prepared.description, "Build a small inventory tool.");
    assert.ok(ready.prepared.preparationToken);
    assert.equal(providerCalls, 12, "Small-brief preparation should not require another AI call");
  } finally {
    release?.();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test("interrupted compute expires and cannot save late, while an uncertain save stays locked", async t => {
  const first = await startGenerationJob("expired-job-owner", "generation");
  const saving = await startGenerationJob("saving-job-owner", "generation");
  await beginGenerationSave("saving-job-owner", saving.job.id);
  const future = Date.now() + 16 * 60_000;
  const clock = t.mock.method(Date, "now", () => future);
  try {
    assert.equal((await latestGenerationJob("expired-job-owner"))?.state, "failed");
    await assert.rejects(beginGenerationSave("expired-job-owner", first.job.id), /expired/);
    assert.equal((await latestGenerationJob("saving-job-owner"))?.state, "running");
    const blocked = await startGenerationJob("saving-job-owner", "generation");
    assert.equal(blocked.created, false, "Never overlap an unconfirmed save");
  } finally {
    clock.mock.restore();
    await failGenerationJob("saving-job-owner", saving.job.id, 500, "Test cleanup");
  }
});

test("a conflicting request ID cannot replace another owner's job in temporary storage", async () => {
  const original = await startGenerationJob("collision-owner", "generation");
  await assert.rejects(startGenerationJob("different-owner", "generation", original.job.id), /already in use/);
  assert.equal((await latestGenerationJob("collision-owner", original.job.id))?.id, original.job.id);
  assert.equal(await latestGenerationJob("different-owner", original.job.id), null);
  await failGenerationJob("collision-owner", original.job.id, 500, "Test cleanup");
});

test("partial previews are owned job progress, never saved review drafts; failures retain them", async () => {
  const { job } = await startGenerationJob("preview-owner", "generation");
  const preview = { title: "Task tracker", completedFiles: 1, totalFiles: 3,
    files: [{ name: "Index", type: "HTML" as const, source: '<main id="tasks">Actual partial page</main>' }] };
  await generationProgress("preview-owner", job.id, "generating", "Writing the client.", preview);
  const status = await latestGenerationJob("preview-owner", job.id);
  assert.deepEqual(status?.preview, preview);
  assert.equal(status?.state, "running");
  assert.equal(status?.draft, undefined);
  assert.equal(await latestGenerationJob("other-preview-owner", job.id), null);
  await assert.rejects(generationProgress("other-preview-owner", job.id, "generating", "Wrong owner", preview));
  await failGenerationJob("preview-owner", job.id, 502, "Provider temporarily unavailable.");
  assert.deepEqual((await latestGenerationJob("preview-owner", job.id))?.preview, preview);
  assert.equal((await latestGenerationJob("preview-owner", job.id))?.draft, undefined);
});

test("the HTTP resume path reuses the same job and immutable saved brief, not newly submitted requirements", async () => {
  const owner = "http-resume-owner";
  const { job } = await startGenerationJob(owner, "generation");
  await initializeGenerationRecovery(owner, job.id, {
    description: "Original immutable inventory requirements.", references: "Original reference facts.", slices: 4,
    checkpoint: { phases: { files: [], chunks: {} } },
  });
  await failGenerationJob(owner, job.id, 504, "Provider unavailable; checkpoint saved", "generation_recoverable");
  let actualPrompt = "";
  messages.create = async (request: { messages: { content: string }[] }) => {
    actualPrompt = request.messages[0].content;
    return { content: [{ type: "text", text: "not JSON" }], stop_reason: "end_turn" };
  };
  const app = express();
  app.use((req, _res, next) => { req.log = { warn: () => {} } as typeof req.log; next(); });
  app.use("/api", router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  try {
    const body = new FormData();
    body.append("description", "Changed requirements must NOT replace saved input.");
    body.append("resume", "true");
    body.append("requestId", job.id);
    const response = await fetch(`http://127.0.0.1:${(server.address() as { port: number }).port}/api/apps-script/jobs/generate`,
      { method: "POST", headers: { Authorization: `Bearer ${owner}` }, body });
    assert.equal(response.status, 202);
    assert.equal((await response.json()).id, job.id);
    for (let i = 0; !actualPrompt && i < 50; i++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.match(actualPrompt, /Original immutable inventory requirements/);
    assert.match(actualPrompt, /Original reference facts/);
    assert.ok(!actualPrompt.includes("Changed requirements"));
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});
