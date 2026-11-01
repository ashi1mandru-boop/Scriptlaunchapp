import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { projectDatabase } from "../projects";

export const AI_RPM = 60;
export const AI_TPM = 100000;
const WINDOW = 60000;
// Keep a reservation through the request and a full minute after it finishes.
// This also covers input consumed during the agent's internal reasoning loop.
const LEASE = 6 * 60000;
type Entry = { id: string; tokens: number; expires: number };
type Budget = { _id: string; entries: Entry[]; blockedUntil: number };
export interface AiRateGate {
  acquire(tokens: number, signal?: AbortSignal, waiting?: (message: string) => Promise<void>): Promise<(actualTokens?: number) => Promise<void>>;
  cooldown(ms: number): Promise<void>;
}

// Only Google's complete usage total may reduce a reservation. Missing or
// invalid usage (including failed/aborted requests) keeps the original bound.
export function settledTokens(reserved: number, actual?: number) {
  return typeof actual === "number" && Number.isSafeInteger(actual) && actual > 0 ? Math.ceil(actual * 1.05) : reserved;
}

export function budgetWait(entries: Entry[], tokens: number, now: number, blockedUntil = 0) {
  const active = entries.filter(entry => entry.expires > now).sort((a, b) => a.expires - b.expires);
  let count = active.length, total = active.reduce((sum, entry) => sum + entry.tokens, 0), wait = 0;
  for (const entry of active) {
    if (count < AI_RPM && total + tokens <= AI_TPM) break;
    wait = entry.expires - now; count--; total -= entry.tokens;
  }
  return Math.max(wait, blockedUntil - now, 0);
}

const memory: Budget = { _id: "antigravity", entries: [], blockedUntil: 0 };
async function store() {
  if (!process.env.MONGODB_URI) return;
  const { client } = await projectDatabase();
  const budgets = client.db("scriptlaunch").collection<Budget>("ai_rate_limits");
  try {
    await budgets.updateOne({ _id: memory._id }, { $setOnInsert: { entries: [], blockedUntil: 0 } }, { upsert: true });
  } catch (error) {
    // Two new replicas may initialize the same shared budget simultaneously.
    if (!error || typeof error !== "object" || !("code" in error) || error.code !== 11000) throw error;
  }
  return budgets;
}

export const sharedAiRateGate: AiRateGate = {
  async acquire(tokens, signal, waiting) {
    if (!Number.isSafeInteger(tokens) || tokens < 1 || tokens > AI_TPM) {
      throw new Error("This AI phase exceeds the 100K per-minute token safety budget. No requirements were truncated and nothing was deployed.");
    }
    let notified = false;
    for (;;) {
      signal?.throwIfAborted();
      const budgets = await store(), now = Date.now();
      const entry: Entry = { id: randomUUID(), tokens, expires: now + LEASE };
      let reserved = false, state: Budget;
      if (budgets) {
        const active = { $filter: { input: "$entries", as: "entry", cond: { $gt: ["$$entry.expires", now] } } };
        reserved = !!await budgets.findOneAndUpdate({
          _id: memory._id,
          blockedUntil: { $lte: now },
          $expr: { $and: [
            { $lt: [{ $size: active }, AI_RPM] },
            { $lte: [{ $sum: { $map: { input: active, as: "entry", in: "$$entry.tokens" } } }, AI_TPM - tokens] },
          ] },
        }, [{ $set: { entries: { $concatArrays: [active, [{ $literal: entry }]] } } }], { returnDocument: "after" });
        state = await budgets.findOne({ _id: memory._id }) ?? memory;
      } else {
        memory.entries = memory.entries.filter(item => item.expires > now);
        reserved = budgetWait(memory.entries, tokens, now, memory.blockedUntil) === 0;
        if (reserved) memory.entries.push(entry);
        state = memory;
      }
      if (reserved) {
        return async (actualTokens?: number) => {
          const tokens = settledTokens(entry.tokens, actualTokens);
          if (budgets) await budgets.updateOne({ _id: memory._id }, { $set: {
            "entries.$[entry].expires": Date.now() + WINDOW, "entries.$[entry].tokens": tokens,
          } }, { arrayFilters: [{ "entry.id": entry.id }] });
          else { entry.expires = Date.now() + WINDOW; entry.tokens = tokens; }
        };
      }
      if (!notified) {
        await waiting?.("Waiting for the shared Antigravity request/token budget. Your generation is still running; requirements are unchanged.");
        notified = true;
      }
      // Short cancellable waits recheck atomic state when another request ends.
      await delay(Math.min(5000, Math.max(100, budgetWait(state.entries, tokens, now, state.blockedUntil))), undefined, { signal });
    }
  },
  async cooldown(ms) {
    const until = Date.now() + ms, budgets = await store();
    if (budgets) await budgets.updateOne({ _id: memory._id }, { $max: { blockedUntil: until } });
    else memory.blockedUntil = Math.max(memory.blockedUntil, until);
  },
};
