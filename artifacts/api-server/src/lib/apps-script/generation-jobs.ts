import { randomUUID } from "node:crypto";
import { MongoServerError, type Collection } from "mongodb";
import type { AppsScriptJob, AppsScriptDraft, AppsScriptPreparedRequirements } from "@workspace/api-zod";
import { getOwnedVersion, ownerKey, projectDatabase, ProjectError } from "../projects";
import { createReviewDraft } from "./review";
import { GenerateAppsScriptResponse } from "@workspace/api-zod";
import type { GeneratedApp, GenerationCheckpoint } from "./generate";
import type { PreparedGenerationInput } from "./prepare-input";

const COMPUTE_MS = 15 * 60_000;
const WORKER_LEASE_MS = 75_000;
export interface GenerationRecovery {
  description: string;
  references: string;
  projectId?: string;
  base?: GeneratedApp;
  confirmedInput?: PreparedGenerationInput;
  expectedVersion?: number;
  baseVersion?: number;
  checkpoint: GenerationCheckpoint;
  slices: number;
}
interface JobRecord extends AppsScriptJob {
  _id: string;
  owner: string;
  active: boolean;
  deadlineAt: Date;
  expiresAt: Date;
  recovery?: GenerationRecovery;
  worker?: string;
  leaseUntil?: Date;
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
  const { _id, owner, active, deadlineAt, expiresAt, recovery, worker, leaseUntil, ...job } = record;
  if (job.state === "running") { delete job.errorCode; delete job.errorStatus; delete job.finishedAt; }
  if (record.recovery && job.state === "failed" && /safe context budget|context budget|invalid JSON|syntax error/i.test(job.message)) {
    job.errorCode = "generation_recoverable";
  }
  // Older new-project jobs hit a false update conflict after BSON converted
  // their absent expectedVersion to null. Offer resume of the SAME checkpoint;
  // do not alter saved projects or classify genuine update conflicts this way.
  if (record.recovery && !record.recovery.base && record.recovery.expectedVersion == null &&
      record.recovery.baseVersion == null && job.state === "failed" && job.errorStatus === 409 &&
      /This project changed in another session or is deploying/.test(job.message)) {
    job.errorCode = "generation_recoverable";
    job.message = "The completed build was blocked by a project-save error. Resume this saved build to finish; completed files and original requirements will be reused. Nothing has been deployed.";
  }
  return job;
}
async function update(owner: string, id: string, values: Partial<JobRecord>, onlyRunning = true, expiredComputeOnly = false, worker?: string) {
  const jobs = await collection();
  const filter = { _id: id, owner: ownerKey(owner), ...(worker ? { worker } : {}), ...(onlyRunning ? { active: true } : {}),
    ...(expiredComputeOnly ? { stage: { $ne: "saving" }, deadlineAt: { $lte: new Date() } } : {}) };
  if (jobs) return (await jobs.updateOne(filter, { $set: values })).matchedCount > 0;
  const record = memory.get(id);
  if (!record || record.owner !== filter.owner || (onlyRunning && !record.active) || worker && record.worker !== worker) return false;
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
    } else if (!record.recovery) {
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

export async function startGenerationJob(owner: string, kind: AppsScriptJob["kind"], requestId: string = randomUUID(), resume = false) {
  const latest = await latestGenerationJob(owner); // reconcile an interrupted old compute
  if (latest?.state === "running" && latest.id !== requestId) return { job: latest, created: false };
  const jobs = await collection(), key = ownerKey(owner);
  const existing = jobs ? await jobs.findOne({ owner: key, $or: [{ _id: requestId }, { active: true }] }) :
    [...memory.values()].find(job => job.owner === key && (job.id === requestId || job.active));
  if (existing) {
    const legacy = !existing.recovery && existing.errorCode === "operation_timeout" && existing.kind === "generation" && !!existing.preview?.files.length;
    if (resume && existing.id === requestId && !existing.active && (existing.recovery && publicJob(existing).errorCode === "generation_recoverable" || legacy)) {
      // Explicit replay of this job ID means resume its ORIGINAL immutable input,
      // never substitute a newly submitted brief into an old source checkpoint.
      const changes = { active: true, state: "running" as const, stage: "recovering",
        message: "Resuming your saved build. Completed files will be reused.",
        ...(existing.recovery ? { recovery: { ...existing.recovery, slices: 0,
          checkpoint: { ...existing.recovery.checkpoint, phases: { ...existing.recovery.checkpoint.phases, repairs: {},
            ...(existing.recovery.checkpoint.phases.sourceBudget ? { sourceBudget: {
              ...existing.recovery.checkpoint.phases.sourceBudget, passes: 0, pending: undefined,
            } } : {}) } } } } : {}), leaseUntil: new Date(0),
        deadlineAt: new Date(Date.now() + COMPUTE_MS), updatedAt: new Date() };
      let revived = false;
      if (jobs) revived = (await jobs.updateOne({ _id: existing.id, owner: key, active: false }, { $set: changes })).matchedCount > 0;
      else if (!existing.active) { Object.assign(existing, changes); revived = true; }
      return { job: publicJob((await latestRecord(owner, existing.id))!), created: legacy && revived };
    }
    return { job: publicJob(existing), created: false };
  }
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
export async function beginGenerationSave(owner: string, id: string, projectId?: string, version?: number, worker?: string) {
  const jobs = await collection();
  const values = { stage: "saving", message: "Generation checks passed. Saving your project and preparing its review.", updatedAt: new Date(), projectId, version };
  if (jobs) {
    const claimed = await jobs.updateOne({ _id: id, owner: ownerKey(owner), active: true, deadlineAt: { $gt: new Date() }, ...(worker ? { worker } : {}) }, { $set: values });
    if (!claimed.matchedCount) throw new ProjectError(504, "This generation expired before saving. Your brief is unchanged.");
  } else {
    const record = memory.get(id);
    if (!record?.active || record.owner !== ownerKey(owner) || record.deadlineAt.getTime() <= Date.now() || worker && record.worker !== worker) throw new ProjectError(504, "This generation expired before saving.");
    Object.assign(record, values);
  }
}

// Recovery input and raw source never enter the status response or signed review
// draft. They expire with the owner-scoped job, and contain no Google tokens.
export async function initializeGenerationRecovery(owner: string, id: string, recovery: GenerationRecovery) {
  if (!await update(owner, id, { recovery: structuredClone(recovery), expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60_000) })) throw new ProjectError(409, "This build is no longer active.");
}
export async function claimGenerationWorker(owner: string, id: string) {
  const jobs = await collection(), now = new Date(), worker = randomUUID();
  const values = { worker, leaseUntil: new Date(Date.now() + WORKER_LEASE_MS), deadlineAt: new Date(Date.now() + COMPUTE_MS) };
  let record: JobRecord | null;
  if (jobs) record = await jobs.findOneAndUpdate({
    _id: id, owner: ownerKey(owner), active: true, kind: "generation", stage: { $ne: "saving" },
    recovery: { $exists: true }, $or: [{ leaseUntil: { $lte: now } }, { leaseUntil: { $exists: false } }],
  }, { $set: values }, { returnDocument: "after" });
  else {
    record = memory.get(id) ?? null;
    if (!record?.active || record.owner !== ownerKey(owner) || !record.recovery || record.stage === "saving" || (record.leaseUntil && record.leaseUntil > now)) return;
    Object.assign(record, values);
  }
  if (record?.recovery) return { worker, recovery: structuredClone(record.recovery) };
  return undefined;
}
export async function workerUpdate(owner: string, id: string, worker: string, values: Partial<Pick<JobRecord, "recovery" | "stage" | "message" | "preview">> = {}) {
  const jobs = await collection();
  const changes = { ...values, updatedAt: new Date(), leaseUntil: new Date(Date.now() + WORKER_LEASE_MS), deadlineAt: new Date(Date.now() + COMPUTE_MS) };
  if (jobs) {
    const result = await jobs.updateOne({ _id: id, owner: ownerKey(owner), active: true, worker, stage: { $ne: "saving" } }, { $set: changes });
    if (result.matchedCount) return;
  } else {
    const record = memory.get(id);
    if (record?.active && record.owner === ownerKey(owner) && record.worker === worker && record.stage !== "saving") { Object.assign(record, structuredClone(changes)); return; }
  }
  throw new ProjectError(409, "Another worker has recovered this build. Reconnecting to its progress.");
}
export async function completeGenerationJob(owner: string, id: string, output: { projectId?: string; version?: number; draft?: AppsScriptDraft; prepared?: AppsScriptPreparedRequirements }) {
  await update(owner, id, {
    ...output, state: "completed", active: false, stage: "completed",
    message: output.prepared ? "Your requirements are ready. Review them before generating." : "Your project is complete and ready for source review. Nothing has been deployed to Google.",
    updatedAt: new Date(), finishedAt: new Date(),
  });
}
export async function failGenerationJob(owner: string, id: string, status: number, message: string, code?: string, expiredComputeOnly = false, worker?: string) {
  await update(owner, id, {
    state: "failed", active: false, stage: "failed", message, errorStatus: status, errorCode: code,
    updatedAt: new Date(), finishedAt: new Date(),
  }, true, expiredComputeOnly, worker);
}
