import { createHash, randomBytes } from "node:crypto";
import { confirmGenerationInput, inputTokenUpperBound, type PreparedGenerationInput } from "./prepare-input";

export interface PreparationContext {
  projectId?: string;
  baseVersion?: number;
  expectedVersion?: number;
}
const contextKey = (context: PreparationContext) => JSON.stringify([context.projectId ?? null, context.baseVersion ?? null, context.expectedVersion ?? null]);
const preparations = new Map<string, { owner: string; expires: number; prepared: PreparedGenerationInput; context: string }>();
const DURATION_MS = 30 * 60 * 1000;
const MAX_PREPARATIONS = 100;
const ownerKey = (owner: string) => createHash("sha256").update(owner).digest("hex");

function prune(now: number) {
  for (const [token, entry] of preparations) if (entry.expires <= now) preparations.delete(token);
}

export function createPreparedRequirements(owner: string, prepared: PreparedGenerationInput, now = Date.now(), context: PreparationContext = {}) {
  prune(now);
  const key = ownerKey(owner);
  // One temporary preparation per account; no OAuth tokens are retained.
  for (const [token, entry] of preparations) if (entry.owner === key) preparations.delete(token);
  if (preparations.size >= MAX_PREPARATIONS) throw new Error("Requirements preparation is busy. Please try again later.");
  const preparationToken = randomBytes(32).toString("hex");
  const expires = now + DURATION_MS;
  preparations.set(preparationToken, { owner: key, expires, prepared: structuredClone(prepared), context: contextKey(context) });
  return {
    preparationToken,
    expiresAt: new Date(expires).toISOString(),
    originalDescription: prepared.inputProcessing.originalDescription ?? prepared.description,
    description: prepared.description,
    inputProcessing: prepared.inputProcessing,
    fixedTokenUpperBound: inputTokenUpperBound("", prepared.references),
  };
}

export function resolvePreparedRequirements(owner: string, token: string, originalDescription: string, confirmedDescription: string, now = Date.now(), context: PreparationContext = {}) {
  prune(now);
  const entry = preparations.get(token);
  if (!entry || entry.owner !== ownerKey(owner)) {
    throw new Error("This requirements preparation expired, belongs to another account, or the server restarted. Prepare your original brief again.");
  }
  if (originalDescription !== (entry.prepared.inputProcessing.originalDescription ?? entry.prepared.description)) {
    throw new Error("The original brief changed. Prepare the updated brief before confirming.");
  }
  if (entry.context !== contextKey(context)) {
    throw new Error("The selected project or version changed. Prepare the requirements again before confirming.");
  }
  return confirmGenerationInput(entry.prepared, confirmedDescription);
}
