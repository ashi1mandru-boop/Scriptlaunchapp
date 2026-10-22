import type { Message, MessageParam } from "@anthropic-ai/sdk/resources/messages";
import pLimit from "p-limit";
import pRetry, { AbortError } from "p-retry";

export const GENERATION_MODEL = "gemini-3.8-flash";
const aiLimit = pLimit(2);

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
  constructor(public readonly status: number) {
    super(status === 429
      ? "Gemini's request quota or rate limit was reached. Check your Gemini API billing and quota, then try again."
      : status === 400 || status === 401 || status === 403
        ? "Gemini rejected the API request. Check the Gemini API key, API restrictions, and project access."
        : `Gemini is temporarily unavailable (HTTP ${status}). Please try again.`);
    this.name = "GeminiError";
  }
}

// Keep the existing generation response boundary so phased output recovery,
// validation, and source approval are independent of the AI provider.
export function createAiClient() {
  return { messages: new GeminiMessages() };
}

class GeminiMessages {
  async create(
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
          maxOutputTokens: request.max_tokens + 2048,
          thinkingConfig: { thinkingBudget: 2048 },
        },
      }),
    });
    // Never expose provider response bodies or request headers in errors.
    if (!response.ok) {
      await response.body?.cancel();
      throw new GeminiError(response.status);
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

// Adapted from the integration's batchProcess utility: bounded concurrency and
// exponential backoff for rate limits, with permanent errors aborted promptly.
export async function batchProcess<T, R>(items: T[], processor: (item: T, index: number) => Promise<R>) {
  return Promise.all(items.map((item, index) => aiLimit(() => pRetry(
    async () => {
      try { return await processor(item, index); }
      catch (error) {
        if (error instanceof GeminiError && (error.status === 429 || error.status >= 500)) throw error;
        throw new AbortError(error instanceof Error ? error : new Error(String(error)));
      }
    },
    { retries: 3, minTimeout: 1000, maxTimeout: 8000, factor: 2 },
  ))));
}
