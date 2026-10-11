import assert from "node:assert/strict";
import { test } from "node:test";
import { DeployAppsScriptBody, GenerateAppsScriptResponse, PrepareAppsScriptResponse } from "@workspace/api-zod";
import { confirmGenerationInput, GENERATION_INPUT_BUDGET, inputTokenUpperBound, prepareGenerationInput } from "../src/lib/apps-script/prepare-input";
import { createPreparedRequirements, resolvePreparedRequirements } from "../src/lib/apps-script/prepared-requirements";
import { createReviewDraft, validateReviewDraft } from "../src/lib/apps-script/review";
import { PRIVATE_MANIFEST } from "../src/lib/apps-script/generate";

test("preparation preserves originals and reference trust boundaries, confirmation uses exact edits", async () => {
  const original = "Original roles admin/member; maximum loan 14 days. ".repeat(1500);
  const prepared = await prepareGenerationInput(original, "REFERENCE_ONLY", async (_text, _budget, kind) =>
    kind === "description" ? "Admin/member equipment checkout, maximum loan 14 days." : "REFERENCE_ONLY");
  const response = JSON.parse(JSON.stringify(PrepareAppsScriptResponse.parse(createPreparedRequirements("prepare-owner", prepared))));
  assert.equal(response.originalDescription, original);
  assert.equal(response.inputProcessing.condensed, true);
  assert.equal(response.fixedTokenUpperBound + Buffer.byteLength(response.description), response.inputProcessing.inputTokenUpperBound);
  const edited = "  Admin/member equipment checkout; maximum loan 7 days. Require return date.  ";
  const confirmed = resolvePreparedRequirements("prepare-owner", response.preparationToken, original, edited);
  assert.equal(confirmed.description, edited);
  assert.equal(confirmed.references, "REFERENCE_ONLY");
  assert.equal(confirmed.inputProcessing.originalDescription, original);
  assert.equal(confirmed.inputProcessing.confirmed, true);
  assert.equal(confirmed.inputProcessing.preparedDescription, edited);
});

test("edited requirements obey the complete budget including references at exact and multibyte boundaries", async () => {
  const prepared = await prepareGenerationInput("Create an equipment tracker", "Reference facts");
  const room = GENERATION_INPUT_BUDGET - inputTokenUpperBound("", prepared.references);
  assert.equal(confirmGenerationInput(prepared, "x".repeat(room)).inputProcessing.inputTokenUpperBound, GENERATION_INPUT_BUDGET);
  assert.throws(() => confirmGenerationInput(prepared, "x".repeat(room + 1)), /exceed.*budget/);
  assert.throws(() => confirmGenerationInput(prepared, "🙂".repeat(Math.ceil(room / 4) + 1)), /exceed.*budget/);
  assert.throws(() => confirmGenerationInput(prepared, " ".repeat(30)), /10–200,000/);
  assert.throws(() => confirmGenerationInput(prepared, "x".repeat(200001)), /10–200,000/);
});

test("preparations reject changed originals, wrong accounts, unknown tokens, expiry and stale preparations", async () => {
  const original = "Build an equipment tracker";
  const prepared = await prepareGenerationInput(original, "");
  const now = Date.now();
  const response = createPreparedRequirements("binding-owner", prepared, now);
  const resolve = (owner: string, token = response.preparationToken, description = original, at = now) =>
    resolvePreparedRequirements(owner, token, description, original, at);
  assert.throws(() => resolve("other-owner"), /another account/);
  assert.throws(() => resolve("binding-owner", "0".repeat(64)), /expired/);
  assert.throws(() => resolve("binding-owner", response.preparationToken, original + " changed"), /original brief changed/);
  assert.doesNotThrow(() => resolve("binding-owner"));
  // Returning to edit or retrying generation need not discard the preparation.
  assert.doesNotThrow(() => resolve("binding-owner"));
  createPreparedRequirements("binding-owner", prepared, now);
  assert.throws(() => resolve("binding-owner"), /expired/);
  const expiring = createPreparedRequirements("expiry-owner", prepared, now);
  assert.throws(() => resolvePreparedRequirements("expiry-owner", expiring.preparationToken, original, original, now + 30 * 60 * 1000), /expired/);
});

test("preparation binds the selected project and base version including their existing-source budget", async () => {
  const original = "Update equipment checkout to require a return date";
  const prepared = await prepareGenerationInput(original, "EXISTING PROJECT SOURCE:\nfunction doGet(){}");
  const context = { projectId: "example-project", baseVersion: 2, expectedVersion: 3 };
  const now = Date.now();
  const response = createPreparedRequirements("version-owner", prepared, now, context);
  const resolve = (value: typeof context | {}) => resolvePreparedRequirements("version-owner", response.preparationToken, original, original, now, value);
  assert.equal(resolve(context).references, prepared.references);
  for (const changed of [{}, { ...context, projectId: "other-project" }, { ...context, baseVersion: 1 }, { ...context, expectedVersion: 4 }]) {
    assert.throws(() => resolve(changed), /selected project or version changed/);
  }
  assert.equal(response.fixedTokenUpperBound, inputTokenUpperBound("", prepared.references));
});

test("confirmed requirements and originals survive the signed source round trip and cannot be changed or removed", async () => {
  const prepared = await prepareGenerationInput("Create a tracker with loans up to 14 days", "");
  const inputProcessing = confirmGenerationInput(prepared, "Create a tracker with loans up to 7 days").inputProcessing;
  const draft = createReviewDraft("signing-owner", {
    title: "Tracker", inputProcessing,
    files: [
      { name: "Code", type: "SERVER_JS", source: "function doGet(){}" },
      { name: "Index", type: "HTML", source: "<h1>Tracker</h1>" },
      { name: "appsscript", type: "JSON", source: JSON.stringify(PRIVATE_MANIFEST) },
    ],
  });
  const payload = JSON.parse(JSON.stringify(GenerateAppsScriptResponse.parse(draft)));
  const parsed = DeployAppsScriptBody.parse({ approved: true, draft: payload });
  const restored = { ...parsed.draft, expiresAt: parsed.draft.expiresAt.toISOString() };
  assert.doesNotThrow(() => validateReviewDraft("signing-owner", restored));
  for (const key of ["originalDescription", "preparedDescription", "confirmed"] as const) {
    const modified = structuredClone(restored);
    delete modified.inputProcessing![key];
    assert.throws(() => validateReviewDraft("signing-owner", modified), /changed/);
  }
  const modified = structuredClone(restored);
  modified.inputProcessing!.preparedDescription += " changed";
  assert.throws(() => validateReviewDraft("signing-owner", modified), /changed/);
});
