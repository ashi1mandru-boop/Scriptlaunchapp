import type { Message, MessageParam } from "@anthropic-ai/sdk/resources/messages";

type GenerationResponse = Pick<Message, "content" | "stop_reason">;

export const MAX_GENERATION_RESPONSES = 3;
const MAX_RESPONSE_CHARACTERS = 300000;

const CONTINUATION_PROMPT = `The previous response reached its output limit. Continue the SAME JSON object from exactly the next character after the previous assistant response, even if it ended inside a JSON string or escape sequence. Do not restart the object, repeat previous characters, add markdown fences, or explain the continuation. Finish only the JSON object requested by the original instructions for this phase, then close it. Keep the remaining code concise without omitting requested functionality.`;

function isCompleteJson(text: string) {
  try {
    JSON.parse(text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim());
    return true;
  } catch {
    return false;
  }
}

// Calls are sequential and bounded. The SDK caller provides retries/backoff;
// account concurrency and hourly limits remain enforced by the generation route.
export async function collectGenerationResponse(
  initialMessages: MessageParam[],
  request: (messages: MessageParam[]) => Promise<GenerationResponse>,
  format: "json" | "source" = "json",
  checkpoint?: { text: string; responses: number; save: () => Promise<void> },
): Promise<string> {
  let text = checkpoint?.text ?? "";
  const limit = checkpoint ? 12 : MAX_GENERATION_RESPONSES;
  for (let attempt = checkpoint?.responses ?? 0; attempt < limit; attempt++) {
    const messages: MessageParam[] = [...initialMessages];
    if (attempt > 0) {
      if (text) messages.push({ role: "assistant", content: text });
      messages.push({
        role: "user",
        content: format === "source"
          ? (text ? "Continue the SAME source file from exactly the next character after the previous response. Do not repeat any characters, restart the file, add fences, JSON, or commentary. Finish the assigned file without omitting functionality."
            : "Return the complete assigned source file now, without fences, JSON, or commentary. Preserve every assigned requirement.")
          : (text ? CONTINUATION_PROMPT : "No text was received before the output limit. Return the complete JSON object requested by the original instructions for this phase, using concise code and no explanation, without omitting requested functionality."),
      });
    }
    const response = await request(messages);
    const chunk = response.content.filter((block) => block.type === "text").map((block) => block.text).join("");
    text += chunk;
    if (text.length > MAX_RESPONSE_CHARACTERS) {
      throw new Error("The generated source bundle is too large. Split this project into smaller apps. Nothing was deployed.");
    }
    if (checkpoint) {
      checkpoint.text = text;
      checkpoint.responses = attempt + 1;
      // Only unfinished source prefixes are resumed. Complete phases are
      // checkpointed by their caller after format and metadata validation.
      if (response.stop_reason === "max_tokens") await checkpoint.save();
    }
    if (response.stop_reason === "end_turn") {
      if (!chunk.trim() && !(checkpoint && text.trim())) throw new Error("Antigravity returned no app code. Please try generating again.");
      return text;
    }
    if (response.stop_reason !== "max_tokens") {
      throw new Error("Antigravity did not finish generating the app. No incomplete code will be offered for deployment. Please try again.");
    }
    // Sometimes the limit is reached after the complete JSON has been emitted.
    // The app's structural, syntax and safety validation still runs afterwards.
    if (format === "json" && isCompleteJson(text)) return text;
  }
  throw new Error("The app is still too large after continuing generation. Split it into smaller apps or use a smaller reference sample. Nothing was deployed.");
}
