import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { MongoClient } from "mongodb";
import { google } from "googleapis";
import express from "express";
import { OAUTH_SCOPES } from "../src/lib/apps-script/constants";
import { PRIVATE_MANIFEST, type GeneratedApp } from "../src/lib/apps-script/generate";
import { createReviewDraft, validateReviewDraft } from "../src/lib/apps-script/review";
import { attachManageProject, projectSourceContext, stripOrchestratorHelp } from "../src/lib/apps-script/project-context";
import { renderHelpGuide } from "../src/lib/apps-script/help-template";
import { claimProjectDeployment, finishProjectDeployment, getOwnedHistory, getOwnedVersion, listOwnedProjects, saveProjectVersion } from "../src/lib/projects";
import projectsRouter from "../src/routes/projects";

const app = express();
app.use((req, _res, next) => { req.log = { warn: () => {} } as typeof req.log; next(); });
app.use("/api", projectsRouter);

// Driver boundary is mocked in this child process only, never in production.
// Exercise transactions, owner filters and routes without touching a real Atlas.
process.env.MONGODB_URI = "mongodb://unit-test.invalid";
process.env.GOOGLE_OAUTH_CLIENT_ID = "unit-test-client";
process.env.SCRIPTLAUNCH_PUBLIC_URL = "https://launcher.example.test/";
const records = { projects: new Map<string, Record<string, any>>(), versions: new Map<string, Record<string, any>>() };
function matches(row: Record<string, any>, filter: Record<string, any>) {
  return Object.entries(filter).every(([key, value]) => typeof value === "object" && value !== null && "$exists" in value
    ? (row[key] !== undefined) === value.$exists : row[key] === value);
}
function collection(name: keyof typeof records) {
  const rows = records[name];
  return {
    createIndex: async () => "index",
    insertOne: async (row: Record<string, any>) => {
      assert.equal(rows.has(row._id), false, "duplicate immutable version");
      rows.set(row._id, structuredClone(row)); return { insertedId: row._id };
    },
    findOne: async (filter: Record<string, any>) => structuredClone([...rows.values()].find((row) => matches(row, filter)) ?? null),
    updateOne: async (filter: Record<string, any>, update: Record<string, any>) => {
      const row = [...rows.values()].find((row) => matches(row, filter));
      if (!row) return { modifiedCount: 0 };
      Object.assign(row, structuredClone(update.$set ?? {}));
      for (const field of Object.keys(update.$unset ?? {})) delete row[field];
      return { modifiedCount: 1 };
    },
    findOneAndUpdate: async (filter: Record<string, any>, update: Record<string, any>) => {
      const row = [...rows.values()].find((row) => matches(row, filter));
      if (!row) return null;
      const before = structuredClone(row); Object.assign(row, update.$set); return before;
    },
    find: (filter: Record<string, any>) => {
      let result = [...rows.values()].filter((row) => matches(row, filter));
      return {
        sort: (sort: Record<string, number>) => {
          const [field, direction] = Object.entries(sort)[0];
          result = result.sort((a, b) => (a[field] > b[field] ? 1 : a[field] < b[field] ? -1 : 0) * direction);
          return { toArray: async () => structuredClone(result) };
        },
      };
    },
  };
}
const originals = { connect: MongoClient.prototype.connect, db: MongoClient.prototype.db, startSession: MongoClient.prototype.startSession, token: google.auth.OAuth2.prototype.getTokenInfo };
MongoClient.prototype.connect = async function () { return this; };
MongoClient.prototype.db = (() => ({ collection })) as unknown as typeof MongoClient.prototype.db;
MongoClient.prototype.startSession = (() => ({
  withTransaction: async (action: () => Promise<void>) => {
    const before = structuredClone(records);
    try { await action(); } catch (error) {
      for (const name of ["projects", "versions"] as const) {
        records[name].clear(); for (const [id, row] of before[name]) records[name].set(id, row);
      }
      throw error;
    }
  }, endSession: async () => {},
})) as unknown as typeof MongoClient.prototype.startSession;
google.auth.OAuth2.prototype.getTokenInfo = (async (token: string) => {
  if (!["test-owner", "other-owner"].includes(token)) throw new Error("invalid");
  return { aud: "unit-test-client", sub: token, scopes: OAUTH_SCOPES };
}) as unknown as typeof google.auth.OAuth2.prototype.getTokenInfo;
after(() => {
  MongoClient.prototype.connect = originals.connect; MongoClient.prototype.db = originals.db;
  MongoClient.prototype.startSession = originals.startSession; google.auth.OAuth2.prototype.getTokenInfo = originals.token;
});
const projectId = randomUUID();
const example: GeneratedApp = { title: "Equipment", files: [
  { name: "Code", type: "SERVER_JS", source: 'function doGet(){return HtmlService.createHtmlOutputFromFile("Index");}' },
  { name: "Index", type: "HTML", source: '<html><body><h1 id="equipment">Equipment</h1></body></html>' },
  { name: "appsscript", type: "JSON", source: JSON.stringify(PRIVATE_MANIFEST) },
] };

test("versions append atomically, keep old source bytes, and reject stale heads", async () => {
  const first = await saveProjectVersion("test-owner", projectId, "Initial equipment app", example);
  assert.equal(first.version, 1);
  const updated = { ...example, files: example.files.map((file) => file.name === "Index" ? { ...file, source: "<h1>Updated</h1>" } : file) };
  const second = await saveProjectVersion("test-owner", projectId, "Add returned checkbox", updated, 1, 1);
  assert.equal(second.version, 2);
  assert.deepEqual((await getOwnedVersion("test-owner", projectId, 1)).files, example.files);
  assert.deepEqual((await getOwnedVersion("test-owner", projectId, 2)).files, updated.files);
  await assert.rejects(saveProjectVersion("test-owner", projectId, "Stale tab", updated, 1, 1), /changed/);
  assert.equal((await getOwnedHistory("test-owner", projectId)).project.latestVersion, 2);
  assert.equal(records.versions.size, 2);
});

test("private project list, history, source and review routes never disclose another owner's code", async () => {
  assert.equal((await listOwnedProjects("other-owner")).length, 0);
  await assert.rejects(getOwnedVersion("other-owner", projectId, 1), /not found/);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const port = (server.address() as { port: number }).port;
  const url = `http://127.0.0.1:${port}/api/projects`;
  try {
    assert.equal((await fetch(url)).status, 401);
    const own = { Authorization: "Bearer test-owner" }, other = { Authorization: "Bearer other-owner" };
    assert.equal((await (await fetch(url, { headers: own })).json()).length, 1);
    for (const path of [`/${projectId}`, `/${projectId}/versions/1`, `/${projectId}/versions/1/review`]) {
      assert.equal((await fetch(url + path, { headers: other, method: path.endsWith("review") ? "POST" : "GET" })).status, 404);
    }
    const source = await (await fetch(`${url}/${projectId}/versions/1`, { headers: own })).json();
    assert.deepEqual(source.files, example.files);
    assert.equal(source.owner, undefined); assert.equal(source._id, undefined);
    const review = await (await fetch(`${url}/${projectId}/versions/1/review`, { method: "POST", headers: own })).json();
    assert.equal(review.projectId, projectId); assert.equal(review.version, 1);
    validateReviewDraft("test-owner", review);
  } finally { await new Promise<void>((resolve) => server.close(() => resolve())); }
});

test("signed reviews bind the saved project ID and version as well as source", () => {
  const review = createReviewDraft("test-owner", { ...example, projectId, version: 1 });
  assert.throws(() => validateReviewDraft("test-owner", { ...review, projectId: randomUUID() }), /changed/);
  assert.throws(() => validateReviewDraft("test-owner", { ...review, version: 2 }), /changed/);
});

test("deployment claim is owner-bound, single-use, and locks the whole project across versions", async () => {
  assert.equal(await claimProjectDeployment("test-owner", projectId, 1), undefined);
  await assert.rejects(claimProjectDeployment("test-owner", projectId, 2), /already deploying/);
  await assert.rejects(saveProjectVersion("test-owner", projectId, "Change while deploying", example, 2, 2), /deploying/);
  const result = { scriptId: "owned-script", deploymentId: "owned-deployment", webAppUrl: "https://script.google.com/test", editorUrl: "https://script.google.com/editor", title: example.title };
  await finishProjectDeployment("test-owner", projectId, 1, result);
  await assert.rejects(claimProjectDeployment("test-owner", projectId, 1), /already submitted/);
  assert.deepEqual(await claimProjectDeployment("test-owner", projectId, 2), result);
  await finishProjectDeployment("test-owner", projectId, 2);
  await assert.rejects(claimProjectDeployment("test-owner", projectId, 2), /already submitted/);
  assert.equal((await getOwnedHistory("test-owner", projectId)).project.deployingVersion, undefined);
});

test("Manage Project uses the configured public URL and strips previous helpers from update context", () => {
  const managed = attachManageProject(example, projectId);
  const index = managed.files.find((file) => file.name === "Index")!.source;
  assert.match(index, /Manage Project/);
  assert.ok(index.includes(`https://launcher.example.test/?project=${projectId}`));
  assert.deepEqual(managed.files[0], example.files[0]);
  const guide = renderHelpGuide(example.title, [{ title: "Example", instruction: "Example", imageAlt: "Example", imageDataUrl: "data:image/jpeg;base64,YQ==" }]);
  const combined = index.replace("<body>", `<body>${guide}`);
  assert.ok(!stripOrchestratorHelp(combined).includes("sl-help-data"));
  const context = projectSourceContext({ ...managed, files: [{ name: "Index", type: "HTML", source: combined }] });
  assert.ok(context.includes("equipment"));
  assert.ok(!context.includes("base64")); assert.ok(!context.includes("Manage Project"));
});
