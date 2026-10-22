import type { Message, MessageParam } from "@anthropic-ai/sdk/resources/messages";
import pLimit from "p-limit";
import { setTimeout as delay } from "node:timers/promises";

export const GENERATION_MODEL = "gemini-3-flash-preview";
export const FALLBACK_GENERATION_MODEL = "gemini-3.5-flash";
const aiLimit = pLimit(2);
const MAX_ATTEMPTS = 3;
type RetryNotice = (message: string) => Promise<void>;

interface GenerationRequest {
  model: string;
  max_tokens: number;
  system: string;
  messages: MessageParam[];
}
interface GeminiResponse {
  candidates?: {
    content?: { parts?: { text?: string; thought?: boolean }[] };
    finishReason?: string;
  }[];
}

export class GeminiError extends Error {
  constructor(public readonly status: number, public readonly retryAfterMs = 1000) {
    super(status === 429
      ? "Gemini's request quota or rate limit was reached. Check your Gemini API billing and quota, then try again."
      : status === 400 || status === 401 || status === 403
        ? "Gemini rejected the API request. Check the Gemini API key, API restrictions, and project access."
        : status === 404
          ? "This Gemini model is unavailable. Please try again shortly."
          : "Gemini is temporarily busy. Your brief is unchanged. Please try again shortly.");
    this.name = "GeminiError";
  }
}

// Keep the existing generation response boundary so phased output recovery,
// validation, and source approval are independent of the AI provider.
export function createAiClient(onRetry?: RetryNotice) {
  return { messages: new GeminiMessages(onRetry) };
}

class GeminiMessages {
  constructor(private readonly onRetry?: RetryNotice) {}
  private modelOverride?: string;

  async create(
    request: GenerationRequest,
    options?: { signal?: AbortSignal },
  ): Promise<Pick<Message, "content" | "stop_reason">> {
    let model = request.model === GENERATION_MODEL ? this.modelOverride ?? request.model : request.model;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      options?.signal?.throwIfAborted();
      try {
        const result = await this.attempt({ ...request, model }, options);
        if (request.model === GENERATION_MODEL && model !== request.model) this.modelOverride = model;
        return result;
      }
      catch (error) {
        options?.signal?.throwIfAborted();
        const retryable = error instanceof GeminiError
          ? [404, 408, 429, 500, 502, 503, 504].includes(error.status)
          : error instanceof TypeError || (error instanceof Error && error.name === "TimeoutError");
        if (!retryable || attempt === MAX_ATTEMPTS - 1) throw error;
        // Per-model quotas can be exhausted while another Gemini model remains
        // available on the same key. Never fail over on credential errors.
        const previousModel = model;
        if (model === GENERATION_MODEL && error instanceof GeminiError &&
            ([404, 429].includes(error.status) || attempt > 0 && error.status >= 500)) {
          model = FALLBACK_GENERATION_MODEL;
        }
        await this.onRetry?.(model !== previousModel
          ? "The first Gemini model is busy or rate-limited. Continuing this step with another Gemini model; your requirements are unchanged."
          : `Gemini is temporarily busy. Retrying this step (${attempt + 2} of ${MAX_ATTEMPTS}); your generation is still running.`);
        const waitMs = error instanceof GeminiError && error.status === 429 && model === previousModel
          ? Math.min(30000, Math.max(error.retryAfterMs, 1000 * (attempt + 1)))
          : 1000 * (attempt + 1);
        await delay(waitMs, undefined, { signal: options?.signal });
      }
    }
    throw new Error("Gemini retries exhausted.");
  }

  private async attempt(
    request: GenerationRequest,
    options?: { signal?: AbortSignal },
  ): Promise<Pick<Message, "content" | "stop_reason">> {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error("Gemini is not configured. Add GEMINI_API_KEY to the server secrets.");
    const signal = options?.signal
      ? AbortSignal.any([options.signal, AbortSignal.timeout(180000)])
      : AbortSignal.timeout(180000);
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(request.model)}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: request.system }] },
        contents: request.messages.map(message => ({
          role: message.role === "assistant" ? "model" : "user",
          parts: typeof message.content === "string" ? [{ text: message.content }] :
            message.content.map(block => {
              if (block.type !== "text") throw new Error("Only text input is supported for project generation.");
              return { text: block.text };
            }),
        })),
        generationConfig: {
          maxOutputTokens: request.max_tokens + 512,
          thinkingConfig: { thinkingBudget: 512 },
        },
      }),
    });
    // Never expose provider response bodies or request headers in errors.
    if (!response.ok) {
      let retryAfterMs = Number(response.headers.get("Retry-After")) * 1000 || 1000;
      if (response.status === 429) {
        // Read only timing metadata; discard provider identifiers and messages.
        const payload = await response.json().catch(() => null) as { error?: { details?: { retryDelay?: string }[] } } | null;
        const retryDelay = payload?.error?.details?.find(detail => typeof detail.retryDelay === "string")?.retryDelay;
        if (retryDelay && /^\d+(?:\.\d+)?s$/.test(retryDelay)) retryAfterMs = Number.parseFloat(retryDelay) * 1000;
      } else await response.body?.cancel();
      throw new GeminiError(response.status, retryAfterMs);
    }
    const result = await response.json() as GeminiResponse;
    const candidate = result.candidates?.[0];
    if (!candidate || !["STOP", "MAX_TOKENS"].includes(candidate.finishReason ?? "")) {
      throw new Error("Gemini could not complete this response. No incomplete app will be offered for deployment.");
    }
    const text = (candidate.content?.parts ?? []).filter(part => !part.thought).map(part => part.text ?? "").join("");
    return {
      content: [{ type: "text", text, citations: null }],
      stop_reason: candidate.finishReason === "MAX_TOKENS" ? "max_tokens" : "end_turn",
    };
  }
}

// One retry policy in the client covers every path, including brief preparation.
// Do not nest retries here: multiplying them delays failures and wastes credits.
export async function batchProcess<T, R>(items: T[], processor: (item: T, index: number) => Promise<R>) {
  return Promise.all(items.map((item, index) => aiLimit(() => processor(item, index))));
}
