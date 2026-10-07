import { createHash } from "node:crypto";
import { Router, type IRouter } from "express";
import multer from "multer";
import { DeployAppsScriptBody, DeployAppsScriptResponse, GetAppsScriptConfigResponse } from "@workspace/api-zod";
import { ALLOWED_EXTENSIONS, MAX_FILE_COUNT, MAX_FILE_SIZE, OAUTH_SCOPES } from "../lib/apps-script/constants";
import { parseReferenceFiles } from "../lib/apps-script/parse-files";
import { generateApp } from "../lib/apps-script/generate";
import { validateGoogleAccess, deployGeneratedApp } from "../lib/apps-script/deploy";

const router: IRouter = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_SIZE, files: MAX_FILE_COUNT, fields: 1, fieldSize: 16000 } });
const active = new Set<string>();
const usage = new Map<string, { count: number; until: number }>();

router.get("/apps-script/config", (_req, res) => {
  res.json(GetAppsScriptConfigResponse.parse({
    googleClientId: process.env.GOOGLE_OAUTH_CLIENT_ID ?? null,
    claudeReady: Boolean(process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY && process.env.AI_INTEGRATIONS_ANTHROPIC_BASE_URL),
    maxFileCount: MAX_FILE_COUNT, maxFileSizeBytes: MAX_FILE_SIZE,
    allowedExtensions: ALLOWED_EXTENSIONS, oauthScopes: OAUTH_SCOPES,
  }));
});

router.post("/apps-script/deploy", (req, res, next) => {
  upload.array("files", MAX_FILE_COUNT)(req, res, (error) => {
    if (error) {
      res.status(400).json({ error: error instanceof multer.MulterError ? "Upload limit exceeded. Use at most 5 files, up to 10 MB each." : "Invalid upload." });
      return;
    }
    next();
  });
}, async (req, res): Promise<void> => {
  const description = req.body?.description;
  const input = DeployAppsScriptBody.safeParse({ description: typeof description === "string" ? description.trim() : description });
  if (!input.success) { res.status(400).json({ error: "Describe your project in 10–12,000 characters." }); return; }
  const accessToken = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
  if (!accessToken) { res.status(401).json({ error: "Connect your Google account before deploying." }); return; }
  if (!process.env.GOOGLE_OAUTH_CLIENT_ID || !process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY || !process.env.AI_INTEGRATIONS_ANTHROPIC_BASE_URL) {
    res.status(502).json({ error: "Google OAuth or Claude is not configured yet." }); return;
  }
  let auth;
  try { auth = await validateGoogleAccess(accessToken); }
  catch { res.status(401).json({ error: "Google authorization is invalid, expired, or missing permissions. Reconnect Google and try again." }); return; }
  const key = createHash("sha256").update(accessToken).digest("hex");
  const now = Date.now();
  for (const [id, item] of usage) if (item.until < now) usage.delete(id);
  const quota = usage.get(key) ?? { count: 0, until: now + 3600000 };
  if (active.has(key) || quota.count >= 5) { res.status(400).json({ error: "A deployment is already running, or this authorization has reached its hourly limit. Please wait before trying again." }); return; }
  active.add(key);
  try {
    let references;
    try { references = await parseReferenceFiles(Array.isArray(req.files) ? req.files : []); }
    catch (error) { res.status(400).json({ error: error instanceof Error ? error.message : "Unable to parse uploads." }); return; }
    quota.count++;
    usage.set(key, quota);
    const app = await generateApp(input.data.description, references);
    const result = await deployGeneratedApp(auth, app);
    res.status(201).json(DeployAppsScriptResponse.parse(result));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Generation or deployment failed.";
    req.log.warn({ message }, "Apps Script deployment failed");
    res.status(502).json({ error: message });
  } finally { active.delete(key); }
});

export default router;
