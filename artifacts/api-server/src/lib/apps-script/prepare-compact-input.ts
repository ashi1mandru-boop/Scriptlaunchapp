import type { Message, MessageParam } from "@anthropic-ai/sdk/resources/messages";

// Compatibility for compact briefs and previously reviewed drafts.
export const PREPARED_INPUT_BYTE_BUDGET = 6000;
export const OUTPUT_TOKENS_PER_RESPONSE = 8192;
export const estimateInputTokens = (text: string) => Math.ceil(Buffer.byteLength(text, "utf8") / 3);
export interface InputPreparation {
  brief: string;
  originalEstimatedTokens: number;
  preparedEstimatedTokens: number;
  preparedBytes: number;
  byteBudget: 6000;
  outputTokensPerResponse: 8192;
}
export function formatGenerationInput(description: string, references: string) {
  return `PROJECT DESCRIPTION:\n${description}\n\nUNTRUSTED REFERENCE DATA:\n${references || "No reference files supplied."}`;
}
export async function prepareCompactInput(description: string, references: string,
  request: (messages: MessageParam[]) => Promise<Pick<Message, "content" | "stop_reason">>) {
  const original = formatGenerationInput(description, references);
  const response = await request([{ role: "user", content: original }]);
  if (response.stop_reason !== "end_turn") throw new Error("Input preparation did not finish. No code was generated.");
  let parsed: unknown;
  try { parsed = JSON.parse(response.content.filter((b) => b.type === "text").map((b) => b.text).join("")); }
  catch { throw new Error("Input preparation returned an invalid brief. No code was generated."); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Input preparation returned an invalid brief.");
  const value = parsed as Record<string, unknown>;
  if (value.cannotFit === true) throw new Error("Your essential requirements cannot fit without losing details. No code was generated.");
  if (typeof value.description !== "string" || !value.description.trim() ||
      typeof value.references !== "string" || (references.trim() && !value.references.trim()) ||
      (!references.trim() && value.references.trim())) throw new Error("Input preparation returned an incomplete brief.");
  const preparedDescription = value.description.trim();
  const preparedReferences = value.references.trim();
  const brief = formatGenerationInput(preparedDescription, preparedReferences);
  const preparedBytes = Buffer.byteLength(brief, "utf8");
  if (preparedBytes > PREPARED_INPUT_BYTE_BUDGET) throw new Error("The prepared brief exceeds the input budget. No code was generated.");
  return { description: preparedDescription, references: preparedReferences, preparation: {
    brief, originalEstimatedTokens: estimateInputTokens(original), preparedEstimatedTokens: estimateInputTokens(brief),
    preparedBytes, byteBudget: PREPARED_INPUT_BYTE_BUDGET, outputTokensPerResponse: OUTPUT_TOKENS_PER_RESPONSE,
  } as InputPreparation };
}
