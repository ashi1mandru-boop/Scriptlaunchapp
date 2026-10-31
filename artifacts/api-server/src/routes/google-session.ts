import { Router } from "express";
import { createGoogleSession, deleteGoogleSession, GoogleSessionAuthorizationError, readGoogleSession, sameOriginSessionWrite } from "../lib/apps-script/google-session";

const router = Router();
router.use((_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); });
router.get("/", async (req, res) => {
  try { res.json({ connected: Boolean(await readGoogleSession(req)) }); }
  catch { res.status(503).json({ error: "Secure connection storage is temporarily unavailable. Please retry." }); }
});
router.use((req, res, next) => {
  if (!sameOriginSessionWrite(req)) { res.status(403).json({ error: "Session changes must originate from this app." }); return; }
  next();
});
router.post("/", async (req, res) => {
  const token = req.body?.accessToken;
  if (typeof token !== "string" || !token || token.length > 8192) { res.status(400).json({ error: "Google authorization is required." }); return; }
  try { await createGoogleSession(req, res, token); res.json({ connected: true }); }
  catch (error) {
    // Never include a token, Google response body or cryptographic detail.
    if (error instanceof GoogleSessionAuthorizationError) { res.status(401).json({ error: "Google authorization is invalid or expired. Reconnect Google." }); return; }
    res.status(503).json({ error: "Unable to save this Google connection. Check that authorization is valid and secure session storage is configured, then retry." });
  }
});
router.delete("/", async (req, res) => {
  try { await deleteGoogleSession(req, res); res.json({ connected: false }); }
  catch { res.status(503).json({ error: "Could not complete sign-out. Retry disconnecting before leaving this browser." }); }
});
export default router;
