import assert from "node:assert/strict";
import { after, test } from "node:test";
import express from "express";
import cookieParser from "cookie-parser";
import { google } from "googleapis";
import sessionRouter from "../src/routes/google-session";
import { restoreGoogleSession } from "../src/lib/apps-script/google-session";
import { OAUTH_SCOPES } from "../src/lib/apps-script/constants";

delete process.env.MONGODB_URI;
process.env.SESSION_SECRET = "session-unit-tests-not-a-real-secret-123456789";
process.env.GOOGLE_OAUTH_CLIENT_ID = "session-test-client";
process.env.NODE_ENV = "test";
const original = google.auth.OAuth2.prototype.getTokenInfo;
google.auth.OAuth2.prototype.getTokenInfo = (async (token: string) => {
  if (token !== "synthetic-google-token") throw new Error("Provider detail must not escape");
  return { aud: "session-test-client", sub: "synthetic-owner", scopes: OAUTH_SCOPES, expiry_date: Date.now() + 3600000 };
}) as typeof original;
after(() => { google.auth.OAuth2.prototype.getTokenInfo = original; });

test("an opaque HttpOnly session restores authorization, enforces CSRF, expires, and disconnects without exposing Google tokens", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const app = express();
  app.use(express.json(), cookieParser());
  app.use("/api/apps-script/session", sessionRouter);
  app.use(restoreGoogleSession);
  app.get("/api/protected", (req, res) => res.json({ matches: req.get("authorization") === "Bearer synthetic-google-token" }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const url = origin + "/api/apps-script/session";
  const login = (accessToken = "synthetic-google-token", requestOrigin = origin) => fetch(url, {
    method: "POST", headers: { "Content-Type": "application/json", Origin: requestOrigin }, body: JSON.stringify({ accessToken }),
  });
  try {
    assert.deepEqual(await (await fetch(url)).json(), { connected: false });
    assert.equal((await login("synthetic-google-token", "https://attacker.invalid")).status, 403);
    const rejected = await login("invalid-token");
    assert.equal(rejected.status, 401);
    assert.ok(!(await rejected.text()).includes("Provider detail"));
    const response = await login();
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { connected: true });
    const setCookie = response.headers.getSetCookie().at(-1)!;
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /SameSite=Lax/);
    assert.match(setCookie, /Path=\/api/);
    assert.ok(!setCookie.includes("synthetic-google-token"));
    const cookie = setCookie.split(";")[0];
    const restored = await fetch(url, { headers: { Cookie: cookie } });
    assert.equal(restored.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await restored.json(), { connected: true });
    assert.deepEqual(await (await fetch(origin + "/api/protected", { headers: { Cookie: cookie, Authorization: "Bearer cookie-session" } })).json(), { matches: true });
    assert.equal((await fetch(url, { method: "DELETE", headers: { Cookie: cookie, Origin: "https://attacker.invalid" } })).status, 403);
    t.mock.timers.tick(3600001);
    assert.deepEqual(await (await fetch(url, { headers: { Cookie: cookie } })).json(), { connected: false });
    assert.equal((await fetch(origin + "/api/protected", { headers: { Cookie: cookie, Authorization: "Bearer cookie-session" } })).status, 401);
    const fresh = await login();
    const nextCookie = fresh.headers.getSetCookie().at(-1)!.split(";")[0];
    assert.notEqual(nextCookie, cookie);
    assert.equal((await fetch(url, { method: "DELETE", headers: { Cookie: nextCookie, Origin: origin } })).status, 200);
    assert.deepEqual(await (await fetch(url, { headers: { Cookie: nextCookie } })).json(), { connected: false });
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});
