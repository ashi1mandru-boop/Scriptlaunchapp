import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { Request, Response, RequestHandler } from "express";
import { projectDatabase } from "../projects";
import { validateGoogleAccess } from "./deploy";

const COOKIE = "scriptlaunch_google";
export const SESSION_BEARER = "cookie-session";
interface Session { _id: string; encrypted: string; expiresAt: Date }
export class GoogleSessionAuthorizationError extends Error {}
const memory = new Map<string, Session>();
let indexed: Promise<unknown> | undefined;
const idHash = (id: string) => createHash("sha256").update(id).digest("hex");
function key() {
  if (!process.env.SESSION_SECRET) throw new Error("Secure sessions require the server SESSION_SECRET.");
  return createHash("sha256").update(process.env.SESSION_SECRET).digest();
}
function seal(token: string) {
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", key(), iv);
  const encrypted = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map(value => value.toString("base64url")).join(".");
}
function open(encrypted: string) {
  const [iv, tag, body] = encrypted.split(".").map(value => Buffer.from(value, "base64url"));
  const cipher = createDecipheriv("aes-256-gcm", key(), iv);
  cipher.setAuthTag(tag);
  return Buffer.concat([cipher.update(body), cipher.final()]).toString("utf8");
}
async function store() {
  if (!process.env.MONGODB_URI) return undefined;
  const { client } = await projectDatabase();
  const sessions = client.db("scriptlaunch").collection<Session>("google_sessions");
  indexed ??= sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }).catch(error => { indexed = undefined; throw error; });
  await indexed;
  return sessions;
}
function cookieOptions(req: Request) {
  return { httpOnly: true, sameSite: "lax" as const, path: "/api",
    secure: process.env.NODE_ENV === "production" || req.secure || req.get("x-forwarded-proto")?.split(",")[0] === "https" };
}
export function sameOriginSessionWrite(req: Request) {
  const origin = req.get("origin");
  if (!origin) return false;
  try {
    const host = new URL(origin).host;
    return [req.get("host"), req.get("x-forwarded-host")?.split(",")[0], process.env.REPLIT_DEV_DOMAIN].includes(host);
  } catch { return false; }
}
function cookieId(req: Request): string | undefined {
  const id = req.cookies?.[COOKIE];
  return typeof id === "string" && /^[A-Za-z0-9_-]{43}$/.test(id) ? idHash(id) : undefined;
}
export async function deleteGoogleSession(req: Request, res: Response) {
  const id = cookieId(req);
  if (id) {
    const sessions = await store();
    if (sessions) await sessions.deleteOne({ _id: id });
    else memory.delete(id);
  }
  res.clearCookie(COOKIE, cookieOptions(req));
}
export async function createGoogleSession(req: Request, res: Response, token: string) {
  let auth;
  try { auth = await validateGoogleAccess(token); }
  catch { throw new GoogleSessionAuthorizationError("Google authorization is invalid or expired."); }
  const expiresAt = new Date(Math.min(auth.expiresAt ?? Date.now() + 3600000, Date.now() + 3600000));
  if (expiresAt.getTime() <= Date.now()) throw new GoogleSessionAuthorizationError("Google authorization has expired.");
  const id = randomBytes(32).toString("base64url");
  const record: Session = { _id: idHash(id), encrypted: seal(token), expiresAt };
  const sessions = await store();
  if (sessions) await sessions.insertOne(record);
  else {
    for (const [id, session] of memory) if (session.expiresAt.getTime() <= Date.now()) memory.delete(id);
    memory.set(record._id, record);
  }
  await deleteGoogleSession(req, res);
  res.cookie(COOKIE, id, { ...cookieOptions(req), expires: expiresAt });
}
export async function readGoogleSession(req: Request) {
  const id = cookieId(req);
  if (!id) return undefined;
  const sessions = await store();
  const record = sessions ? await sessions.findOne({ _id: id }) : memory.get(id);
  if (!record || record.expiresAt.getTime() <= Date.now()) return undefined;
  try { return open(record.encrypted); }
  catch { return undefined; } // A rotated server key invalidates old sessions.
}
export const restoreGoogleSession: RequestHandler = async (req, res, next) => {
  const authorization = req.get("authorization");
  if (authorization && authorization !== `Bearer ${SESSION_BEARER}`) { next(); return; }
  try {
    const token = await readGoogleSession(req);
    if (token) req.headers.authorization = `Bearer ${token}`;
    else if (authorization) { res.status(401).json({ error: "Your Google connection expired. Reconnect Google; saved projects and checkpoints are unchanged." }); return; }
    next();
  } catch { res.status(503).json({ error: "Secure connection storage is temporarily unavailable. Your saved work is unchanged." }); }
};
