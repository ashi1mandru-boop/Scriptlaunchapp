import Anthropic from "@anthropic-ai/sdk";
import pLimit from "p-limit";
import pRetry, { AbortError } from "p-retry";

export const GENERATION_MODEL = "claude-sonnet-5";
const aiLimit = pLimit(2);

export function createAiClient() {
  return new Anthropic({
    apiKey: process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY,
    baseURL: process.env.AI_INTEGRATIONS_ANTHROPIC_BASE_URL,
    maxRetries: 2,
    timeout: 180000,
  });
}

// Adapted from the integration's batchProcess utility: bounded concurrency and
// exponential backoff for rate limits, with permanent errors aborted promptly.
export async function batchProcess<T, R>(items: T[], processor: (item: T, index: number) => Promise<R>) {
  return Promise.all(items.map((item, index) => aiLimit(() => pRetry(
    async () => {
      try { return await processor(item, index); }
      catch (error) {
        if (error instanceof Anthropic.RateLimitError) throw error;
        throw new AbortError(error instanceof Error ? error : new Error(String(error)));
      }
    },
    { retries: 3, minTimeout: 1000, maxTimeout: 8000, factor: 2 },
  ))));
}
