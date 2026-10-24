// Manual Mongo persistence/fencing verification. No AI requests, real user
// records, Google tokens or deployments. Removes only its own synthetic job.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { projectDatabase } from "../src/lib/projects";
import { beginGenerationSave, claimGenerationWorker, initializeGenerationRecovery, latestGenerationJob, startGenerationJob, workerUpdate } from "../src/lib/apps-script/generation-jobs";

if (!process.env.MONGODB_URI) throw new Error("This manual check requires configured Mongo storage.");
const owner = `recovery-smoke-${randomUUID()}`;
const { client } = await projectDatabase();
let id: string | undefined;
try {
  const started = await startGenerationJob(owner, "generation");
  id = started.job.id;
  await initializeGenerationRecovery(owner, id, {
    description: "Synthetic recovery test requirements", references: "", slices: 1,
    checkpoint: { phases: { files: [{ name: "Code", type: "SERVER_JS", source: "function savedModule(){return 1}" }], chunks: {} } },
  });
  const first = await claimGenerationWorker(owner, id);
  assert.ok(first);
  assert.equal(await claimGenerationWorker(owner, id), undefined);
  await workerUpdate(owner, id, first.worker, { message: "Synthetic completed file checkpoint" });
  // Simulate a process which stopped renewing its execution lease.
  const jobs = client.db("scriptlaunch").collection("generation_jobs");
  await jobs.updateOne({ _id: id }, { $set: { leaseUntil: new Date(0) } });
  const second = await claimGenerationWorker(owner, id);
  assert.ok(second);
  assert.equal(second.recovery.checkpoint.phases.files[0].source, "function savedModule(){return 1}");
  assert.equal(await claimGenerationWorker("not-the-owner", id), undefined);
  await assert.rejects(workerUpdate(owner, id, first.worker, { message: "Stale write" }), /Another worker/);
  await assert.rejects(beginGenerationSave(owner, id, undefined, undefined, first.worker), /expired/);
  const status = await latestGenerationJob(owner, id);
  assert.equal(status?.state, "running");
  assert.equal("recovery" in status!, false);
  assert.equal("worker" in status!, false);
  console.log(JSON.stringify({ verified: true, persistedCheckpoint: true, staleWritesBlocked: true, aiRequests: 0, deployed: false }));
} finally {
  if (id) await client.db("scriptlaunch").collection("generation_jobs").deleteOne({ _id: id });
  await client.close();
}
