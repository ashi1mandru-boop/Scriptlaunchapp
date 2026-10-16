import assert from "node:assert/strict";
import { after, test } from "node:test";
import Anthropic from "@anthropic-ai/sdk";
import { google } from "googleapis";
import express from "express";
import appsScriptRouter from "../src/routes/apps-script";
import { OAUTH_SCOPES } from "../src/lib/apps-script/constants";
import { aiAuthorizationBackoff, recordAiAuthorizationFailure } from "../src/lib/apps-script/ai-service-status";

// Boundary mocks are isolated to this test process. No provider, database or
// Google writes are contacted, and no runtime auth bypass is introduced.
delete process.env.MONGODB_URI;
process.env.GOOGLE_OAUTH_CLIENT_ID = "operation-test-client";
process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY = "unit-test-placeholder";
process.env.AI_INTEGRATIONS_ANTHROPIC_BASE_URL = "https://unit-test.invalid";
const messages = Object.getPrototypeOf(new Anthropic({ apiKey: "unit-test-placeholder" }).messages);
const originalCreate = messages.create;
const originalToken = google.auth.OAuth2.prototype.getTokenInfo;
const invalidResult = { content: [{ type: "text", text: "not JSON" }], stop_reason: "end_turn" };
messages.create = async () => invalidResult;
google.auth.OAuth2.prototype.getTokenInfo = (async (token: string) => ({ aud: "operation-test-client", sub: token, scopes: OAUTH_SCOPES })) as typeof originalToken;
after(() => { messages.create = originalCreate; google.auth.OAuth2.prototype.getTokenInfo = originalToken; });

const app = express();
app.use((req, _res, next) => { req.log = { warn: () => {} } as typeof req.log; next(); });
app.use("/api", appsScriptRouter);

test("real route permits repeated failed retries, distinguishes busy requests, and gives an exact hourly reset", async () => {
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/apps-script`;
  const call = (path: string, owner = "retry-owner") => {
    const body = new FormData(); body.append("description", "Build a small inventory tool.");
    return fetch(url + path, { method: "POST", headers: { Authorization: `Bearer ${owner}` }, body });
  };
  try {
    for (let attempt = 0; attempt < 8; attempt++) {
      const result = await call("/generate");
      assert.equal(result.status, 502, "Failed generation must not become an hourly-limit error");
      assert.match((await result.json()).error, /invalid JSON/);
    }
    for (let attempt = 0; attempt < 5; attempt++) assert.equal((await call("/prepare")).status, 200);
    const limited = await call("/prepare");
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get("Retry-After")) > 3500);
    assert.match((await limited.json()).error, /completed 5 preparations.*Failed attempts do not count/);
    assert.equal((await call("/generate")).status, 502, "Preparation allowance is separate");

    let release!: () => void;
    let started!: () => void;
    const waiting = new Promise<void>((resolve) => { started = resolve; });
    messages.create = () => { started(); return new Promise((resolve) => { release = () => resolve(invalidResult); }); };
    const first = call("/generate", "busy-owner");
    await waiting;
    const busy = await call("/generate", "busy-owner");
    assert.equal(busy.status, 409);
    assert.equal(busy.headers.get("Retry-After"), "30");
    assert.match((await busy.json()).error, /generation.*still running.*not the hourly limit/);
    release();
    assert.equal((await first).status, 502);
    messages.create = async () => invalidResult;
    assert.equal((await call("/generate", "busy-owner")).status, 502, "The busy lock is released after failure");
  } finally { await new Promise<void>((resolve) => server.close(() => resolve())); }
});

test("AI authorization failure is a safe 503, not a Google-login 401 or generic 502, and repeated attempts back off", async () => {
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/apps-script`;
  let providerCalls = 0;
  messages.create = async () => {
    providerCalls++;
    throw Object.assign(new Error('ApiKey not approved; internal-provider-response'), { status: 401 });
  };
  try {
    const call = () => {
      const body = new FormData();
      body.append("description", "Build a small inventory tool.");
      return fetch(url + "/generate", { method: "POST", headers: { Authorization: "Bearer ai-auth-owner" }, body });
    };
    const first = await call();
    assert.equal(first.status, 503);
    const error = await first.json();
    assert.equal(error.code, "ai_authorization_unavailable");
    assert.match(error.error, /AI service.*authorization.*description and files are unchanged/);
    assert.ok(!JSON.stringify(error).includes("internal-provider-response"));
    assert.equal(first.headers.get("Retry-After"), "60");
    const second = await call();
    assert.equal(second.status, 503);
    assert.equal(providerCalls, 1, "Rejected credentials must not trigger SDK or repeated-request retry storms");
    const config = await fetch(url + "/config");
    assert.equal((await config.json()).claudeReady, false, "Presence of secrets must not override a known authorization failure");
  } finally {
    messages.create = originalCreate;
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test("authorization backoff expires, includes wrapped 403s, and ignores ordinary provider failures", () => {
  const now = Date.now();
  assert.equal(recordAiAuthorizationFailure({ cause: { status: 403 } }, now), true);
  assert.equal(aiAuthorizationBackoff(now), 60);
  assert.equal(aiAuthorizationBackoff(now + 60000), 0, "Restored credentials can be used again; no permanent lockout");
  assert.equal(recordAiAuthorizationFailure({ status: 429 }, now + 60000), false);
  assert.equal(recordAiAuthorizationFailure({ status: 500 }, now + 60000), false);
});
