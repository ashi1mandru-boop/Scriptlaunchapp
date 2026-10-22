import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createAiClient, GENERATION_MODEL, FALLBACK_GENERATION_MODEL, GeminiError } from "../src/lib/apps-script/ai-client";

const originalFetch = globalThis.fetch;
process.env.GEMINI_API_KEY = "test-key-not-a-secret";
after(() => { globalThis.fetch = originalFetch; });
const request = {
  model: GENERATION_MODEL, max_tokens: 8192, system: "Generate source.",
  messages: [{ role: "user" as const, content: "Build an app." }, { role: "assistant" as const, content: "partial" }],
};

test("Gemini request uses the server key, system instructions, model role and output reserve", async () => {
  globalThis.fetch = (async (url, options) => {
    assert.ok(String(url).endsWith(`${GENERATION_MODEL}:generateContent`));
    assert.ok(!String(url).includes("test-key"));
    const headers = options?.headers as Record<string, string>;
    assert.equal(headers["x-goog-api-key"], "test-key-not-a-secret");
    const body = JSON.parse(String(options?.body));
    assert.equal(body.systemInstruction.parts[0].text, request.system);
    assert.equal(body.contents[1].role, "model");
    assert.equal(body.generationConfig.maxOutputTokens, 8704);
    assert.equal(body.generationConfig.thinkingConfig.thinkingBudget, 512);
    return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "private thought", thought: true }, { text: "source" }] } }] });
  }) as typeof fetch;
  const result = await createAiClient().messages.create(request);
  assert.equal(result.stop_reason, "end_turn");
  assert.equal(result.content[0].type === "text" && result.content[0].text, "source");
});

test("output limits continue; blocked responses cannot become complete source", async () => {
  globalThis.fetch = (async () => Response.json({ candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [{ text: "partial" }] } }] })) as typeof fetch;
  assert.equal((await createAiClient().messages.create(request)).stop_reason, "max_tokens");
  globalThis.fetch = (async () => Response.json({ candidates: [{ finishReason: "SAFETY" }] })) as typeof fetch;
  await assert.rejects(createAiClient().messages.create(request), /No incomplete app/);
});

test("provider errors preserve status without leaking response details", async () => {
  for (const status of [400, 401, 403]) {
    globalThis.fetch = (async () => new Response("sensitive provider response", { status })) as typeof fetch;
    await assert.rejects(createAiClient().messages.create(request), error => {
      assert.ok(error instanceof GeminiError);
      assert.equal(error.status, status);
      assert.ok(!error.message.includes("sensitive"));
      return true;
    });
  }
});

test("persistent 503 retries just this step and fails over to another Gemini model", async () => {
  const models: string[] = [], notices: string[] = [];
  globalThis.fetch = (async url => {
    models.push(String(url));
    return models.length < 3 ? new Response("unavailable", { status: 503 }) :
      Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "recovered" }] } }] });
  }) as typeof fetch;
  const result = await createAiClient(async notice => { notices.push(notice); }).messages.create(request);
  assert.equal(result.stop_reason, "end_turn");
  assert.ok(models[0].includes(GENERATION_MODEL));
  assert.ok(models[1].includes(GENERATION_MODEL));
  assert.ok(models[2].includes(FALLBACK_GENERATION_MODEL));
  assert.equal(notices.length, 2);
  assert.match(notices[1], /another Gemini model/);
});

test("quota failover is bounded and avoids repeatedly hitting the same model", async () => {
  const models: string[] = [];
  globalThis.fetch = (async url => {
    models.push(String(url));
    return new Response("quota detail", { status: 429 });
  }) as typeof fetch;
  await assert.rejects(createAiClient().messages.create(request), error => error instanceof GeminiError && error.status === 429);
  assert.equal(models.length, 3);
  assert.ok(models[0].includes(GENERATION_MODEL));
  assert.ok(models[1].includes(FALLBACK_GENERATION_MODEL));
  assert.ok(models[2].includes(FALLBACK_GENERATION_MODEL));
});

test("cancelling retry backoff stops further calls", async () => {
  const controller = new AbortController();
  let calls = 0;
  globalThis.fetch = (async () => { calls++; return new Response("busy", { status: 503 }); }) as typeof fetch;
  await assert.rejects(createAiClient(async () => { controller.abort(); }).messages.create(request, { signal: controller.signal }), { name: "AbortError" });
  assert.equal(calls, 1);
});

test("cancellation reaches the Gemini transport", async () => {
  const controller = new AbortController();
  controller.abort();
  globalThis.fetch = (async (_url, options) => { options?.signal?.throwIfAborted(); throw new Error("not aborted"); }) as typeof fetch;
  await assert.rejects(createAiClient().messages.create(request, { signal: controller.signal }), { name: "AbortError" });
});
