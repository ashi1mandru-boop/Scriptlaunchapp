import assert from "node:assert/strict";
import { test } from "node:test";
import { google } from "googleapis";
import { DeployAppsScriptBody, GenerateAppsScriptResponse } from "@workspace/api-zod";
import { PRIVATE_MANIFEST, describeCapabilities, type GeneratedApp } from "../src/lib/apps-script/generate";
import { createReviewDraft, validateReviewDraft, consumeReviewDraft } from "../src/lib/apps-script/review";
import { deployGeneratedApp } from "../src/lib/apps-script/deploy";

const app: GeneratedApp = {
  title: "Review example",
  files: [
    { name: "Code", type: "SERVER_JS", source: 'function doGet(){return HtmlService.createHtmlOutputFromFile("Index");}' },
    { name: "Index", type: "HTML", source: "<h1>Example</h1><script>console.log('example')</script>" },
    { name: "appsscript", type: "JSON", source: JSON.stringify(PRIVATE_MANIFEST, null, 2) },
  ],
};

test("signed sources survive the API JSON/date round trip without changing bytes", () => {
  const draft = createReviewDraft("owner", app);
  const response = JSON.parse(JSON.stringify(GenerateAppsScriptResponse.parse(draft)));
  const approval = DeployAppsScriptBody.parse({ approved: true, draft: response });
  const restored = { ...approval.draft, expiresAt: approval.draft.expiresAt.toISOString() };
  assert.doesNotThrow(() => validateReviewDraft("owner", restored));
  assert.deepEqual(restored.files, app.files);
});

test("the deployment contract rejects the old one-step request and absent/false approval", () => {
  const draft = createReviewDraft("owner", app);
  for (const input of [{ description: "Please build my app" }, { draft }, { approved: false, draft }]) {
    assert.equal(DeployAppsScriptBody.safeParse(input).success, false);
  }
});

test("prepared brief survives the review contract and cannot be altered or removed", () => {
  const preparation = {
    brief: "PROJECT DESCRIPTION:\nEquipment tracker",
    originalEstimatedTokens: 150,
    preparedEstimatedTokens: 20,
    preparedBytes: 38,
    byteBudget: 6000 as const,
    outputTokensPerResponse: 8192 as const,
  };
  const draft = createReviewDraft("owner", { ...app, preparation });
  const response = JSON.parse(JSON.stringify(GenerateAppsScriptResponse.parse(draft)));
  const approval = DeployAppsScriptBody.parse({ approved: true, draft: response });
  const restored = { ...approval.draft, expiresAt: approval.draft.expiresAt.toISOString() };
  assert.deepEqual(restored.preparation, preparation);
  assert.doesNotThrow(() => validateReviewDraft("owner", restored));
  const changed = structuredClone(restored);
  changed.preparation!.brief = "Different requirements";
  assert.throws(() => validateReviewDraft("owner", changed), /changed/);
  delete changed.preparation;
  assert.throws(() => validateReviewDraft("owner", changed), /changed/);
});

test("changing source, manifest, title, capability explanation, expiry, or owner invalidates approval", () => {
  const draft = createReviewDraft("owner", app);
  for (const change of [
    (d: typeof draft) => { d.files[0].source += "\n// modified"; },
    (d: typeof draft) => { d.files[2].source = '{"webapp":{"access":"ANYONE","executeAs":"USER_DEPLOYING"}}'; },
    (d: typeof draft) => { d.files.reverse(); },
    (d: typeof draft) => { d.title = "Different app"; },
    (d: typeof draft) => { d.capabilities.push({ service: "Fake", description: "Safe" }); },
    (d: typeof draft) => { d.expiresAt = new Date(Date.now() + 3600000).toISOString(); },
    (d: typeof draft) => { d.reviewToken = "0".repeat(64); },
  ]) {
    const modified = structuredClone(draft);
    change(modified);
    assert.throws(() => validateReviewDraft("owner", modified), /changed/);
  }
  assert.throws(() => validateReviewDraft("other owner", draft), /changed/);
});

test("expired and already-submitted reviews cannot deploy", () => {
  const now = Date.now();
  const draft = createReviewDraft("owner", app, now);
  assert.doesNotThrow(() => validateReviewDraft("owner", draft, now));
  assert.throws(() => validateReviewDraft("owner", draft, now + 30 * 60 * 1000), /expired/);
  consumeReviewDraft(draft);
  assert.throws(() => validateReviewDraft("owner", draft, now), /already been submitted/);
});

test("capabilities flag Google services and external requests without claiming an audit", () => {
  const capabilities = describeCapabilities([
    { name: "Code", type: "SERVER_JS", source: "SpreadsheetApp.openById(id); GmailApp.sendEmail(to,subject,body); UrlFetchApp.fetch(url); Drive.Files.list();" },
  ]);
  assert.deepEqual(capabilities.map((item) => item.service), ["Google Sheets", "Google Drive", "Email", "External connections"]);
  assert.deepEqual(describeCapabilities(app.files), []);
});

test("Google receives exactly the reviewed files with owner-only, accessing-user defaults", async () => {
  const original = google.script;
  const uploaded: unknown[] = [];
  const writes: string[] = [];
  google.script = (() => ({
    projects: {
      create: async () => { writes.push("create"); return { data: { scriptId: "test-script" } }; },
      updateContent: async (request: { requestBody: { files: unknown[] } }) => { writes.push("upload"); uploaded.push(...request.requestBody.files); },
      versions: { create: async () => { writes.push("version"); return { data: { versionNumber: 1 } }; } },
      deployments: { create: async () => { writes.push("deploy"); return { data: { deploymentId: "test-deployment", entryPoints: [{ webApp: { url: "https://script.google.com/test" } }] } }; } },
    },
  })) as typeof google.script;
  try {
    const result = await deployGeneratedApp(new google.auth.OAuth2(), app);
    assert.deepEqual(writes, ["create", "upload", "version", "deploy"]);
    assert.deepEqual(uploaded, app.files);
    const manifest = JSON.parse((uploaded[2] as { source: string }).source);
    assert.deepEqual(manifest.webapp, { access: "MYSELF", executeAs: "USER_ACCESSING" });
    assert.equal(result.webAppUrl, "https://script.google.com/test");
  } finally { google.script = original; }
});

test("iterative deployments update the same Google project and deployment URL with exact approved files", async () => {
  const original = google.script;
  const writes: string[] = [];
  google.script = (() => ({
    projects: {
      create: async () => { throw new Error("Must not create another Google project"); },
      updateContent: async (request: { scriptId: string; requestBody: { files: unknown[] } }) => {
        assert.equal(request.scriptId, "existing-script"); assert.deepEqual(request.requestBody.files, app.files); writes.push("upload");
      },
      versions: { create: async () => { writes.push("version"); return { data: { versionNumber: 2 } }; } },
      deployments: {
        create: async () => { throw new Error("Must not replace the deployed app link"); },
        update: async (request: { deploymentId: string; requestBody: { deploymentConfig: { versionNumber: number } } }) => {
          assert.equal(request.deploymentId, "existing-deployment"); assert.equal(request.requestBody.deploymentConfig.versionNumber, 2);
          writes.push("update"); return { data: { deploymentId: "existing-deployment" } };
        },
      },
    },
  })) as typeof google.script;
  try {
    const result = await deployGeneratedApp(new google.auth.OAuth2(), app, { scriptId: "existing-script", deploymentId: "existing-deployment", webAppUrl: "https://script.google.com/stable-link" });
    assert.deepEqual(writes, ["upload", "version", "update"]);
    assert.equal(result.webAppUrl, "https://script.google.com/stable-link");
  } finally { google.script = original; }
});
