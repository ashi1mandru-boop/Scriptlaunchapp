import { randomUUID } from "node:crypto";
import { MongoServerError, type Collection } from "mongodb";
import type { AppsScriptJob, AppsScriptDraft, AppsScriptPreparedRequirements } from "@workspace/api-zod";
import { getOwnedVersion, ownerKey, projectDatabase, ProjectError } from "../projects";
import { createReviewDraft } from "./review";
import { GenerateAppsScriptResponse } from "@workspace/api-zod";

const COMPUTE_MS = 15 * 60_000;
interface JobRecord extends AppsScriptJob {
  _id: string;
  owner: string;
  active: boolean;
  deadlineAt: Date;
  expiresAt: Date;
}
const memory = new Map<string, JobRecord>();
let indexes: Promise<unknown> | undefined;
async function collection(): Promise<Collection<JobRecord> | undefined> {
  if (!process.env.MONGODB_URI) return;
  const { client } = await projectDatabase();
  const jobs = client.db("scriptlaunch").collection<JobRecord>("generation_jobs");
  if (!indexes) {
    indexes = Promise.all([
      jobs.createIndex({ owner: 1 }, { unique: true, partialFilterExpression: { active: true } }),
      jobs.createIndex({ owner: 1, startedAt: -1 }),
      jobs.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    ]).catch(error => { indexes = undefined; throw error; });
  }
  await indexes;
  return jobs;
}
function publicJob(record: JobRecord): AppsScriptJob {
  const { _id, owner, active, deadlineAt, expiresAt, ...job } = record;
  return job;
}
async function update(owner: string, id: string, values: Partial<JobRecord>, onlyRunning = true, expiredComputeOnly = false) {
  const jobs = await collection();
  const filter = { _id: id, owner: ownerKey(owner), ...(onlyRunning ? { active: true } : {}),
    ...(expiredComputeOnly ? { stage: { $ne: "saving" }, deadlineAt: { $lte: new Date() } } : {}) };
  if (jobs) return (await jobs.updateOne(filter, { $set: values })).matchedCount > 0;
  const record = memory.get(id);
  if (!record || record.owner !== filter.owner || (onlyRunning && !record.active)) return false;
  if (expiredComputeOnly && (record.stage === "saving" || record.deadlineAt.getTime() > Date.now())) return false;
  Object.assign(record, values);
  return true;
}
async function latestRecord(owner: string, id?: string) {
  const jobs = await collection(), key = ownerKey(owner);
  if (jobs) return jobs.findOne({ owner: key, ...(id ? { _id: id } : {}) }, { sort: { active: -1, startedAt: -1 } });
  for (const [id, job] of memory) if (job.expiresAt.getTime() < Date.now()) memory.delete(id);
  return [...memory.values()].filter(job => job.owner === key && (!id || job.id === id)).sort((a, b) => Number(b.active) - Number(a.active) || b.startedAt.getTime() - a.startedAt.getTime())[0] ?? null;
}

export async function latestGenerationJob(owner: string, id?: string): Promise<AppsScriptJob | null> {
  let record = await latestRecord(owner, id);
  if (!record) return null;
  // An interrupted compute cannot later save: the saving transition is a
  // deadline-checked compare-and-set. Never expire a possibly ongoing save.
  if (record.active && (record.stage === "saving" || record.deadlineAt.getTime() <= Date.now())) {
    if (record.stage === "saving" && record.projectId && record.version) {
      try {
        await getOwnedVersion(owner, record.projectId, record.version);
        await completeGenerationJob(owner, record.id, { projectId: record.projectId, version: record.version });
      } catch (error) {
        if (!(error instanceof ProjectError && error.status === 404)) throw error;
      }
    } else {
      await failGenerationJob(owner, record.id, 504, "This generation stopped or exceeded its time limit before saving. Your brief is unchanged. You can try again.", "operation_timeout", true);
    }
    record = await latestRecord(owner, id);
  }
  if (!record) return null;
  const job = publicJob(record);
  if (job.state === "completed" && job.kind === "generation" && job.projectId && job.version) {
    job.draft = GenerateAppsScriptResponse.parse(createReviewDraft(owner, await getOwnedVersion(owner, job.projectId, job.version)));
  }
  return job;
}

export async function startGenerationJob(owner: string, kind: AppsScriptJob["kind"], requestId: string = randomUUID()) {
  await latestGenerationJob(owner); // reconcile an interrupted old compute
  const jobs = await collection(), key = ownerKey(owner);
  const existing = jobs ? await jobs.findOne({ owner: key, $or: [{ _id: requestId }, { active: true }] }) :
    [...memory.values()].find(job => job.owner === key && (job.id === requestId || job.active));
  if (existing) return { job: publicJob(existing), created: false };
  const now = new Date();
  const record: JobRecord = {
    _id: requestId, id: requestId, owner: key, kind, active: true, state: "running",
    stage: "starting", message: kind === "generation" ? "Your project is starting. You can safely refresh projects while it runs." : "Preparing your requirements.",
    startedAt: now, updatedAt: now, deadlineAt: new Date(Date.now() + COMPUTE_MS),
    expiresAt: new Date(Date.now() + (jobs ? 24 * 60 : 30) * 60_000),
  };
  if (jobs) {
    try { await jobs.insertOne(record); }
    catch (error) {
      if (!(error instanceof MongoServerError && error.code === 11000)) throw error;
      const active = await jobs.findOne({ owner: key, $or: [{ _id: requestId }, { active: true }] });
      if (!active) throw error;
      return { job: publicJob(active), created: false };
    }
  } else {
    if (memory.has(record.id)) throw new ProjectError(409, "This generation ID is already in use. Submit a new request.");
    memory.set(record.id, record);
  }
  return { job: publicJob(record), created: true };
}
export async function generationProgress(owner: string, id: string, stage: string, message: string, preview?: AppsScriptJob["preview"]) {
  if (!await update(owner, id, { stage, message, ...(preview ? { preview } : {}), updatedAt: new Date() })) {
    throw new ProjectError(409, "This generation is no longer active. Refresh projects to check its outcome.");
  }
}
export async function beginGenerationSave(owner: string, id: string, projectId?: string, version?: number) {
  const jobs = await collection();
  const values = { stage: "saving", message: "Generation checks passed. Saving your project and preparing its review.", updatedAt: new Date(), projectId, version };
  if (jobs) {
    const claimed = await jobs.updateOne({ _id: id, owner: ownerKey(owner), active: true, deadlineAt: { $gt: new Date() } }, { $set: values });
    if (!claimed.matchedCount) throw new ProjectError(504, "This generation expired before saving. Your brief is unchanged.");
  } else {
    const record = memory.get(id);
    if (!record?.active || record.owner !== ownerKey(owner) || record.deadlineAt.getTime() <= Date.now()) throw new ProjectError(504, "This generation expired before saving.");
    Object.assign(record, values);
  }
}
export async function completeGenerationJob(owner: string, id: string, output: { projectId?: string; version?: number; draft?: AppsScriptDraft; prepared?: AppsScriptPreparedRequirements }) {
  await update(owner, id, {
    ...output, state: "completed", active: false, stage: "completed",
    message: output.prepared ? "Your requirements are ready. Review them before generating." : "Your project is complete and ready for source review. Nothing has been deployed to Google.",
    updatedAt: new Date(), finishedAt: new Date(),
  });
}
export async function failGenerationJob(owner: string, id: string, status: number, message: string, code?: string, expiredComputeOnly = false) {
  await update(owner, id, {
    state: "failed", active: false, stage: "failed", message, errorStatus: status, errorCode: code,
    updatedAt: new Date(), finishedAt: new Date(),
  }, true, expiredComputeOnly);
}
