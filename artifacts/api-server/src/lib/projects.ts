import { createHash } from "node:crypto";
import { MongoClient, MongoError, type ClientSession } from "mongodb";
import type { AppsScriptDeployment, SavedProject, ProjectVersion } from "@workspace/api-zod";
import type { GeneratedApp } from "./apps-script/generate";

export class ProjectError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export function projectFailure(error: unknown) {
  return error instanceof ProjectError ? error : error instanceof MongoError ?
    new ProjectError(503, "MongoDB project storage is unavailable. Retry after checking Atlas; no save or deployment success has been confirmed.") : undefined;
}

interface ProjectRecord extends SavedProject {
  _id: string;
  owner: string;
  deployingVersion?: number;
}
interface VersionRecord extends ProjectVersion {
  _id: string;
  owner: string;
  status: "saved" | "deploying" | "deployed" | "failed";
}

let connection: Promise<MongoClient> | undefined;
export async function projectDatabase() {
  if (!process.env.MONGODB_URI) throw new ProjectError(503, "Project storage is not configured. Add the server-side MONGODB_URI secret.");
  if (!connection) {
    const pending = (async () => {
      const client = new MongoClient(process.env.MONGODB_URI!, {
        tls: true, maxPoolSize: 10, maxIdleTimeMS: 30000,
        serverSelectionTimeoutMS: 10000, connectTimeoutMS: 10000, socketTimeoutMS: 30000,
      });
      try {
        await client.connect();
        const db = client.db("scriptlaunch");
        await Promise.all([
          db.collection("projects").createIndex({ owner: 1, updatedAt: -1 }),
          db.collection("projects").createIndex({ owner: 1, createdAt: 1 }),
          db.collection("versions").createIndex({ projectId: 1, version: 1 }, { unique: true }),
        ]);
        return client;
      } catch {
        await client.close().catch(() => {});
        throw new ProjectError(503, "Cannot connect securely to MongoDB Atlas. Check Atlas Network Access, database-user permissions, and the MONGODB_URI secret. Nothing was saved.");
      }
    })();
    connection = pending;
    void pending.catch(() => { if (connection === pending) connection = undefined; });
  }
  const client = await connection;
  const db = client.db("scriptlaunch");
  return { client, projects: db.collection<ProjectRecord>("projects"), versions: db.collection<VersionRecord>("versions") };
}

export const ownerKey = (owner: string) => createHash("sha256").update(owner).digest("hex");
export const validProjectId = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);

export async function listOwnedProjects(owner: string) {
  const { projects } = await projectDatabase();
  return projects.find({ owner: ownerKey(owner) }, { projection: { _id: 0, owner: 0, deployingVersion: 0 } }).sort({ updatedAt: -1 }).toArray();
}

export async function getOwnedProject(owner: string, projectId: string, session?: ClientSession) {
  if (!validProjectId(projectId)) throw new ProjectError(404, "Project not found.");
  const { projects } = await projectDatabase();
  const project = await projects.findOne({ _id: projectId, owner: ownerKey(owner) }, { session });
  if (!project) throw new ProjectError(404, "Project not found.");
  return project;
}

export async function getOwnedVersion(owner: string, projectId: string, version: number) {
  await getOwnedProject(owner, projectId);
  if (!Number.isSafeInteger(version) || version < 1) throw new ProjectError(404, "Version not found.");
  const { versions } = await projectDatabase();
  const result = await versions.findOne({ projectId, version, owner: ownerKey(owner) });
  if (!result) throw new ProjectError(404, "Version not found.");
  return result;
}

export async function getOwnedHistory(owner: string, projectId: string) {
  const project = await getOwnedProject(owner, projectId);
  const { versions } = await projectDatabase();
  const history = await versions.find({ projectId, owner: ownerKey(owner) }, {
    projection: { _id: 0, version: 1, title: 1, description: 1, createdAt: 1, baseVersion: 1, deployment: 1 },
  }).sort({ version: -1 }).toArray();
  return { project, versions: history };
}

// A new version is append-only. Expected head protects another tab/session's work.
// The project head and source snapshot commit together, or not at all.
export async function saveProjectVersion(owner: string, projectId: string, description: string, app: GeneratedApp, expectedVersion?: number | null, baseVersion?: number) {
  // BSON serializes an explicitly undefined field as null by default. Resumed
  // new-project jobs must still INSERT, not try to update a nonexistent head.
  expectedVersion = expectedVersion ?? undefined;
  if (expectedVersion !== undefined && (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1)) {
    throw new ProjectError(400, "A project update requires a valid expected version.");
  }
  if (expectedVersion === undefined && baseVersion != null) {
    throw new ProjectError(400, "A base version requires an expected project version.");
  }
  const { client, projects, versions } = await projectDatabase();
  const key = ownerKey(owner), createdAt = new Date();
  const version = expectedVersion === undefined ? 1 : expectedVersion + 1;
  const session = client.startSession();
  try {
    await session.withTransaction(async () => {
      if (expectedVersion === undefined) {
        await projects.insertOne({ _id: projectId, owner: key, id: projectId, title: app.title, latestVersion: 1, createdAt, updatedAt: createdAt }, { session });
      } else {
        const updated = await projects.updateOne(
          { _id: projectId, owner: key, latestVersion: expectedVersion, deployingVersion: { $exists: false } },
          { $set: { latestVersion: version, title: app.title, updatedAt: createdAt } }, { session },
        );
        if (updated.modifiedCount !== 1) throw new ProjectError(409, "This project changed in another session or is deploying. Reload its history before generating another version.");
      }
      await versions.insertOne({
        _id: `${projectId}:${version}`, owner: key, projectId, version, createdAt,
        description, status: "saved", ...(baseVersion ? { baseVersion } : {}),
        title: app.title, files: app.files,
        ...(app.inputProcessing ? { inputProcessing: app.inputProcessing } : {}),
        ...(app.helpGuide ? { helpGuide: app.helpGuide } : {}),
        ...(app.preparation ? { preparation: app.preparation } : {}),
      }, { session });
    }, { writeConcern: { w: "majority" } });
  } finally { await session.endSession(); }
  return { ...app, projectId, version };
}

export async function claimProjectDeployment(owner: string, projectId: string, version: number) {
  const { client, projects, versions } = await projectDatabase();
  await getOwnedVersion(owner, projectId, version);
  const key = ownerKey(owner), session = client.startSession();
  let deployment: AppsScriptDeployment | undefined;
  try {
    await session.withTransaction(async () => {
      const locked = await projects.findOneAndUpdate(
        { _id: projectId, owner: key, deployingVersion: { $exists: false } },
        { $set: { deployingVersion: version } }, { session, returnDocument: "before" },
      );
      if (!locked) throw new ProjectError(409, "This project is already deploying. Wait before trying again.");
      const revision = await versions.updateOne(
        { projectId, version, owner: key, status: "saved" },
        { $set: { status: "deploying" } }, { session },
      );
      if (revision.modifiedCount !== 1) throw new ProjectError(409, "This version was already submitted. Generate a new version before deploying again.");
      deployment = locked.deployment;
    }, { writeConcern: { w: "majority" } });
  } finally { await session.endSession(); }
  return deployment;
}

export async function finishProjectDeployment(owner: string, projectId: string, version: number, deployment?: AppsScriptDeployment) {
  const { client, projects, versions } = await projectDatabase();
  const key = ownerKey(owner), session = client.startSession();
  try {
    await session.withTransaction(async () => {
      await versions.updateOne({ projectId, version, owner: key, status: "deploying" }, {
        $set: { status: deployment ? "deployed" : "failed", ...(deployment ? { deployment } : {}) },
      }, { session });
      await projects.updateOne({ _id: projectId, owner: key, deployingVersion: version }, {
        $unset: { deployingVersion: "" },
        $set: { updatedAt: new Date(), ...(deployment ? { deployment } : {}) },
      }, { session });
    }, { writeConcern: { w: "majority" } });
  } finally { await session.endSession(); }
}
