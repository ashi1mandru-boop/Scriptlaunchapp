import type { Message, MessageParam } from "@anthropic-ai/sdk/resources/messages";
import pLimit from "p-limit";
import { setTimeout as delay } from "node:timers/promises";
import { sharedAiRateGate, type AiRateGate } from "./ai-rate-limit";

export const GENERATION_MODEL = "antigravity-preview-09-2026";
const aiLimit = pLimit(2);
const MAX_ATTEMPTS = 3;
type RetryNotice = (message: string) => Promise<void>;
interface GenerationRequest {
  model: string;
  max_tokens: number;
  system: string;
  messages: MessageParam[];
}
interface Interaction {
  status?: string;
  usage?: { total_tokens?: number };
  steps?: { type?: string; content?: { type?: string; text?: string }[] }[];
}

export class GeminiError extends Error {
  constructor(public readonly status: number, public readonly retryAfterMs = 60000, public readonly dailyQuota = false) {
    super(status === 429
      ? dailyQuota
        ? "Antigravity's daily quota was reached. Wait for Google's quota reset or check the project's quota in AI Studio. Nothing was deployed."
        : "Antigravity's request or token quota was reached. Other apps using the same Google project also consume this quota. Try again after the cooldown."
      : status === 400 || status === 401 || status === 403
        ? "Google rejected this app's Antigravity request. Check Gemini API key restrictions and Antigravity access for this Google project."
        : status === 404
          ? "The Antigravity agent is unavailable for this Google project. Check agent access in Google AI Studio."
          : "Antigravity is temporarily busy. Your brief is unchanged. Please try again shortly.");
    this.name = "GeminiError";
  }
}

// Preserve the phased-output boundary; every AI path uses the agent, never a
// silent fallback to a Flash model with a different quota.
export function createAiClient(onRetry?: RetryNotice, gate: AiRateGate = sharedAiRateGate) {
  return { messages: new AntigravityMessages(onRetry, gate) };
}
class AntigravityMessages {
  constructor(private readonly onRetry: RetryNotice | undefined, private readonly gate: AiRateGate) {}
  async create(request: GenerationRequest, options?: { signal?: AbortSignal }): Promise<Pick<Message, "content" | "stop_reason">> {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      options?.signal?.throwIfAborted();
      try { return await this.attempt(request, options); }
      catch (error) {
        options?.signal?.throwIfAborted();
        const retryable = error instanceof GeminiError
          ? !error.dailyQuota && [408, 429, 500, 502, 503, 504].includes(error.status)
          : error instanceof TypeError || (error instanceof Error && error.name === "TimeoutError");
        if (error instanceof GeminiError && error.status === 429) await this.gate.cooldown(error.retryAfterMs);
        if (!retryable || attempt === MAX_ATTEMPTS - 1) throw error;
        // Do not shorten Google's Retry-After. Very long quotas fail explicitly
        // rather than keeping an owner waiting beyond the generation deadline.
        const waitMs = error instanceof GeminiError && error.status === 429 ? error.retryAfterMs : 1000 * (attempt + 1);
        if (waitMs > 120000) throw error;
        await this.onRetry?.(`Antigravity is busy or rate-limited. Waiting ${Math.ceil(waitMs / 1000)} seconds before retry ${attempt + 2} of ${MAX_ATTEMPTS}; your requirements are unchanged.`);
        await delay(waitMs, undefined, { signal: options?.signal });
      }
    }
    throw new Error("Antigravity retries exhausted.");
  }
  private async attempt(request: GenerationRequest, options?: { signal?: AbortSignal }): Promise<Pick<Message, "content" | "stop_reason">> {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error("Antigravity is not configured. Add GEMINI_API_KEY to the server secrets.");
    if (request.model !== GENERATION_MODEL) throw new Error("All ScriptLaunch AI requests must use Antigravity.");
    const input = request.messages.map(message => ({
      role: message.role === "assistant" ? "model" : "user",
      content: typeof message.content === "string" ? [{ type: "text", text: message.content }] :
        message.content.map(block => {
          if (block.type !== "text") throw new Error("Only text input is supported for project generation.");
          return { type: "text", text: block.text };
        }),
    }));
    // UTF-8 is an intentionally conservative bound, NOT an exact token count.
    // Reserve input + the full visible output allowance + agent reasoning room.
    const budget = Buffer.byteLength(request.system + JSON.stringify(input), "utf8") + request.max_tokens + 4096;
    const release = await this.gate.acquire(Math.ceil(budget * 1.05), options?.signal, this.onRetry);
    let actualTokens: number | undefined;
    try {
      const signal = options?.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(150000)]) : AbortSignal.timeout(150000);
      const response = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
        method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey }, signal,
        body: JSON.stringify({
          agent: GENERATION_MODEL, input, system_instruction: request.system,
          // Required by the managed agent. Each phase has a fresh isolated
          // environment; no OAuth tokens, secrets or local files are provided.
          environment: "remote", tools: [],
          agent_config: { type: "antigravity", max_total_tokens: budget },
        }),
      });
      if (!response.ok) {
        const retryAfter = response.headers.get("Retry-After");
        let retryAfterMs = retryAfter
          ? (/^\d+(?:\.\d+)?$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now())
          : 60000;
        let dailyQuota = false;
        if (response.status === 429) {
          const payload = await response.json().catch(() => null) as { error?: { details?: { retryDelay?: string; violations?: { quotaId?: string }[] }[] } } | null;
          for (const detail of payload?.error?.details ?? []) {
            if (detail.retryDelay && /^\d+(?:\.\d+)?s$/.test(detail.retryDelay)) retryAfterMs = Math.max(retryAfterMs, Number.parseFloat(detail.retryDelay) * 1000);
            if (detail.violations?.some(item => /per.?day|daily/i.test(item.quotaId ?? ""))) dailyQuota = true;
          }
        } else await response.body?.cancel();
        throw new GeminiError(response.status, Math.max(1000, Number.isFinite(retryAfterMs) ? retryAfterMs : 60000), dailyQuota);
      }
      const result = await response.json() as Interaction;
      if (!["completed", "incomplete"].includes(result.status ?? "")) {
        throw new Error("Antigravity did not finish this phase. No incomplete app will be offered for deployment.");
      }
      // Interactions usage.total_tokens includes the agent's reasoning, unlike
      // visible output length. Never estimate actual usage from returned code.
      const reportedTokens = result.usage?.total_tokens;
      if (typeof reportedTokens === "number" && Number.isSafeInteger(reportedTokens) && reportedTokens > 0) {
        actualTokens = reportedTokens;
      }
      const output = result.steps?.filter(step => step.type === "model_output").at(-1);
      const text = (output?.content ?? []).filter(part => part.type === "text").map(part => part.text ?? "").join("");
      return { content: [{ type: "text", text, citations: null }], stop_reason: result.status === "incomplete" ? "max_tokens" : "end_turn" };
    } finally { await release(actualTokens); }
  }
}
export async function batchProcess<T, R>(items: T[], processor: (item: T, index: number) => Promise<R>) {
  return Promise.all(items.map((item, index) => aiLimit(() => processor(item, index))));
}
