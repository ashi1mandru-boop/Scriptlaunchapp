import assert from "node:assert/strict";
import { test } from "node:test";
import type { Message } from "@anthropic-ai/sdk/resources/messages";
import { estimateInputTokens, formatGenerationInput, prepareCompactInput as prepareGenerationInput, PREPARED_INPUT_BYTE_BUDGET } from "../src/lib/apps-script/prepare-compact-input";

function response(value: unknown, stop_reason: Message["stop_reason"] = "end_turn") {
  return { content: [{ type: "text" as const, text: JSON.stringify(value), citations: null }], stop_reason };
}

test("automatically prepares a compact brief and preserves separate reference facts", async () => {
  const description = "Build a checkout tool. ".repeat(100) + "Roles: admin/member. Maximum loan: 14 days. Require return dates.";
  const references = "REFERENCE FILE: stock.csv\nitem,quantity\nCamera,2";
  let calls = 0;
  const result = await prepareGenerationInput(description, references, async (messages) => {
    calls++;
    assert.equal(messages[0].content, formatGenerationInput(description, references));
    return response({ description: "Equipment checkout; admin/member roles; maximum loan 14 days; require return dates.", references: "Stock schema: item,quantity. Camera stock: 2." });
  });
  assert.equal(calls, 1);
  assert.match(result.description, /14 days/);
  assert.match(result.references, /Camera stock: 2/);
  assert.match(result.preparation.brief, /UNTRUSTED REFERENCE DATA/);
  assert.ok(result.preparation.preparedEstimatedTokens < result.preparation.originalEstimatedTokens);
  assert.equal(result.preparation.preparedBytes, Buffer.byteLength(result.preparation.brief));
  assert.equal(result.preparation.byteBudget, 6000);
  assert.equal(result.preparation.outputTokensPerResponse, 8192);
});

test("short descriptions are prepared too and absent references stay absent", async () => {
  const result = await prepareGenerationInput("Build a to-do list with add/delete.", "", async () => response({ description: "To-do list: add and delete tasks.", references: "" }));
  assert.equal(result.references, "");
  assert.match(result.preparation.brief, /No reference files supplied/);
});

test("enforces the full labelled input budget at the exact boundary without slicing", async () => {
  const overhead = Buffer.byteLength(formatGenerationInput("", ""));
  const description = "x".repeat(PREPARED_INPUT_BYTE_BUDGET - overhead);
  const result = await prepareGenerationInput("Create a project", "", async () => response({ description, references: "" }));
  assert.equal(result.preparation.preparedBytes, PREPARED_INPUT_BYTE_BUDGET);
  assert.equal(result.description, description);
  await assert.rejects(prepareGenerationInput("Create a project", "", async () => response({ description: description + "x", references: "" })), /exceeds the input budget/);
});

test("multibyte text cannot evade the budget by using fewer characters", async () => {
  assert.equal(estimateInputTokens("🙂"), 2);
  await assert.rejects(prepareGenerationInput("Create a project", "", async () => response({ description: "🙂".repeat(1600), references: "" })), /exceeds the input budget/);
});

test("rejects inability to fit instead of silently dropping essential requirements", async () => {
  await assert.rejects(prepareGenerationInput("Create a large app", "Essential exact records", async () => response({ cannotFit: true })), /without losing details.*No code was generated/);
});

test("rejects invalid, blank, missing-reference and invented-reference briefs", async () => {
  for (const value of [null, [], {}, { description: "", references: "" }, { description: "Build it", references: 12 }]) {
    await assert.rejects(prepareGenerationInput("Create a project", "", async () => response(value)), /invalid brief|incomplete brief/);
  }
  await assert.rejects(prepareGenerationInput("Create a project", "Real reference", async () => response({ description: "Build it", references: "" })), /incomplete brief/);
  await assert.rejects(prepareGenerationInput("Create a project", "", async () => response({ description: "Build it", references: "Invented data" })), /incomplete brief/);
  await assert.rejects(prepareGenerationInput("Create a project", "", async () => ({ ...response({}), content: [{ type: "text", text: "Not JSON", citations: null }] })), /invalid brief/);
});

test("truncation, refusals and provider errors cannot be forwarded to code generation", async () => {
  for (const stop of ["max_tokens", "refusal", "stop_sequence"] as const) {
    await assert.rejects(prepareGenerationInput("Create a project", "", async () => response({ description: "Build it", references: "" }, stop)), /did not finish.*No code was generated/);
  }
  await assert.rejects(prepareGenerationInput("Create a project", "", async () => { throw new Error("Provider unavailable"); }), /Provider unavailable/);
});
