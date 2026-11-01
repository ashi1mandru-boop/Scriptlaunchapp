import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createAiClient, GENERATION_MODEL, GeminiError } from "../src/lib/apps-script/ai-client";
import { budgetWait, settledTokens, type AiRateGate } from "../src/lib/apps-script/ai-rate-limit";

const originalFetch = globalThis.fetch;
process.env.GEMINI_API_KEY = "test-key-not-a-secret";
after(() => { globalThis.fetch = originalFetch; });
const gate: AiRateGate = { acquire: async () => async () => {}, cooldown: async () => {} };
const request = {
  model: GENERATION_MODEL, max_tokens: 8192, system: "Generate source.",
  messages: [{ role: "user" as const, content: "Build an app." }, { role: "assistant" as const, content: "partial" }],
};
const completed = (text = "source") => Response.json({ status: "completed", steps: [
  { type: "thought", content: [{ type: "text", text: "private thought" }] },
  { type: "model_output", content: [{ type: "text", text }] },
] });

test("all AI calls use the Antigravity agent, server key, isolated environment and full output budget", async () => {
  let reserved = 0, released = false;
  const tracked: AiRateGate = {
    acquire: async tokens => { reserved = tokens; return async () => { released = true; }; },
    cooldown: async () => {},
  };
  globalThis.fetch = (async (url, options) => {
    assert.equal(String(url), "https://generativelanguage.googleapis.com/v1beta/interactions");
    assert.equal((options?.headers as Record<string, string>)["x-goog-api-key"], "test-key-not-a-secret");
    const body = JSON.parse(String(options?.body));
    assert.equal(body.agent, GENERATION_MODEL);
    assert.equal(body.system_instruction, request.system);
    assert.equal(body.input[1].role, "model");
    assert.deepEqual(body.tools, []);
    assert.equal(body.environment, "remote");
    assert.equal(body.agent_config.type, "antigravity");
    assert.ok(body.agent_config.max_total_tokens >= 8192 + 4096);
    assert.equal(reserved, Math.ceil(body.agent_config.max_total_tokens * 1.05));
    return completed();
  }) as typeof fetch;
  const result = await createAiClient(undefined, tracked).messages.create(request);
  assert.equal(result.stop_reason, "end_turn");
  assert.equal(result.content[0].type === "text" && result.content[0].text, "source");
  assert.ok(released);
});

test("incomplete agent output continues; non-completed states fail closed", async () => {
  globalThis.fetch = (async () => Response.json({ status: "incomplete", steps: [{ type: "model_output", content: [{ type: "text", text: "partial" }] }] })) as typeof fetch;
  assert.equal((await createAiClient(undefined, gate).messages.create(request)).stop_reason, "max_tokens");
  for (const status of ["requires_action", "in_progress", "failed", "cancelled"]) {
    globalThis.fetch = (async () => Response.json({ status })) as typeof fetch;
    await assert.rejects(createAiClient(undefined, gate).messages.create(request), /No incomplete app/);
  }
});

test("authorization and unavailable agent errors never retry or leak provider details", async () => {
  for (const status of [400, 401, 403, 404]) {
    let calls = 0;
    globalThis.fetch = (async () => { calls++; return new Response("sensitive provider response", { status }); }) as typeof fetch;
    await assert.rejects(createAiClient(undefined, gate).messages.create(request), error => {
      assert.ok(error instanceof GeminiError);
      assert.equal(error.status, status);
      assert.ok(!error.message.includes("sensitive"));
      return true;
    });
    assert.equal(calls, 1);
  }
});

test("503 retry stays on Antigravity instead of consuming unrelated Flash quotas", async () => {
  let calls = 0;
  globalThis.fetch = (async (_url, options) => {
    assert.equal(JSON.parse(String(options?.body)).agent, GENERATION_MODEL);
    return ++calls < 2 ? new Response("busy", { status: 503 }) : completed("recovered");
  }) as typeof fetch;
  assert.equal((await createAiClient(undefined, gate).messages.create(request)).stop_reason, "end_turn");
  assert.equal(calls, 2);
});

test("429 propagates shared Retry-After cooldown; long quota waits are not shortened", async () => {
  let cooldown = 0, calls = 0, releases = 0;
  const tracked: AiRateGate = { acquire: async () => async () => { releases++; }, cooldown: async ms => { cooldown = ms; } };
  globalThis.fetch = (async () => {
    calls++;
    return new Response("quota detail", { status: 429, headers: { "Retry-After": "180" } });
  }) as typeof fetch;
  await assert.rejects(createAiClient(undefined, tracked).messages.create(request), error => error instanceof GeminiError && error.status === 429);
  assert.equal(cooldown, 180000);
  assert.equal(calls, 1);
  assert.equal(releases, 1);
});

test("daily quota exhaustion fails without retrying", async () => {
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    return Response.json({ error: { details: [{ violations: [{ quotaId: "RequestsPerDayPerProject" }] }] } }, { status: 429 });
  }) as typeof fetch;
  await assert.rejects(createAiClient(undefined, gate).messages.create(request), /daily quota/);
  assert.equal(calls, 1);
});

test("cancelling retry backoff stops further calls", async () => {
  const controller = new AbortController();
  let calls = 0;
  globalThis.fetch = (async () => { calls++; return new Response("busy", { status: 503 }); }) as typeof fetch;
  await assert.rejects(createAiClient(async () => { controller.abort(); }, gate).messages.create(request, { signal: controller.signal }), { name: "AbortError" });
  assert.equal(calls, 1);
});

test("rolling shared budget respects both RPM and TPM and shared cooldown", () => {
  const now = 10000;
  assert.equal(budgetWait([], 100000, now), 0);
  assert.equal(budgetWait([{ id: "one", tokens: 60000, expires: now + 5000 }], 40001, now), 5000);
  assert.equal(budgetWait([{ id: "one", tokens: 60000, expires: now + 5000 }], 40000, now), 0);
  const full = Array.from({ length: 60 }, (_, i) => ({ id: String(i), tokens: 1, expires: now + 1000 + i }));
  assert.equal(budgetWait(full, 1, now), 1000);
  assert.equal(budgetWait([], 1, now, now + 7000), 7000);
  assert.equal(budgetWait([{ id: "expired", tokens: 100000, expires: now }], 1, now), 0);
});

test("completed and incomplete interactions settle using provider totals, never visible text estimates", async () => {
  for (const status of ["completed", "incomplete"]) {
    let actual: number | undefined;
    const tracked: AiRateGate = {
      acquire: async () => async tokens => { actual = tokens; }, cooldown: async () => {},
    };
    globalThis.fetch = (async () => Response.json({
      status, usage: { total_tokens: 1234 },
      steps: [{ type: "model_output", content: [{ type: "text", text: "source" }] }],
    })) as typeof fetch;
    await createAiClient(undefined, tracked).messages.create(request);
    assert.equal(actual, 1234);
  }
});

test("missing, invalid or failed usage retains the conservative reservation", async () => {
  for (const usage of [undefined, {}, { total_tokens: 0 }, { total_tokens: -1 }, { total_tokens: "42" }, { total_tokens: 1.5 }]) {
    let actual: number | undefined = 999;
    const tracked: AiRateGate = { acquire: async () => async tokens => { actual = tokens; }, cooldown: async () => {} };
    globalThis.fetch = (async () => Response.json({
      status: "completed", usage, steps: [{ type: "model_output", content: [{ type: "text", text: "source" }] }],
    })) as typeof fetch;
    await createAiClient(undefined, tracked).messages.create(request);
    assert.equal(actual, undefined);
  }
  let actual: number | undefined = 999;
  const tracked: AiRateGate = { acquire: async () => async tokens => { actual = tokens; }, cooldown: async () => {} };
  globalThis.fetch = (async () => Response.json({ status: "failed", usage: { total_tokens: 1 } })) as typeof fetch;
  await assert.rejects(createAiClient(undefined, tracked).messages.create(request));
  assert.equal(actual, undefined);
});

test("settlement frees unused TPM but retains RPM, cooldown and over-budget usage", () => {
  const now = 10000;
  const entry = { id: "completed", tokens: 80000, expires: now + 60000 };
  assert.equal(budgetWait([entry], 30000, now), 60000);
  entry.tokens = settledTokens(entry.tokens, 12000);
  assert.equal(entry.tokens, 12600);
  assert.equal(budgetWait([entry], 30000, now), 0);
  assert.equal(budgetWait([entry], 30000, now, now + 5000), 5000);
  assert.equal(budgetWait(Array.from({ length: 60 }, (_, i) => ({ ...entry, id: String(i), tokens: 1 })), 1, now), 60000);
  assert.equal(settledTokens(80000), 80000);
  assert.equal(settledTokens(80000, NaN), 80000);
  assert.equal(settledTokens(80000, 90000), 94500);
});
