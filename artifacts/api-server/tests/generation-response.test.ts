import assert from "node:assert/strict";
import { test } from "node:test";
import type { Message, MessageParam } from "@anthropic-ai/sdk/resources/messages";
import { collectGenerationResponse, MAX_GENERATION_RESPONSES } from "../src/lib/apps-script/generation-response";

test("an explicit end marker can finish a checkpointed prefix without duplicating source", async () => {
  const source = "<script>function load(){}load();</script>\n";
  const checkpoint = { text: source, responses: 1, save: async () => {} };
  const result = await collectGenerationResponse([{ role: "user", content: "Complete the original file" }], async messages => {
    assert.ok(messages.some(message => message.role === "assistant" && message.content === source));
    return { content: [{ type: "text", text: "\n", citations: null }], stop_reason: "end_turn" };
  }, "source", checkpoint);
  assert.equal(result, source + "\n");
});

const initial: MessageParam[] = [{ role: "user", content: "Build a personal equipment tracker." }];
const complete = JSON.stringify({
  title: "Equipment tracker",
  files: [
    { name: "Code", type: "SERVER_JS", source: 'function doGet(){return HtmlService.createHtmlOutputFromFile("Index");}' },
    { name: "Index", type: "HTML", source: '<h1>Café equipment</h1>\n<script>const label = "Camera";</script>' },
  ],
});

function response(text: string, stop_reason: Message["stop_reason"] = "end_turn"): Pick<Message, "content" | "stop_reason"> {
  return { content: [{ type: "text", text, citations: null }], stop_reason };
}

test("normal complete generation uses exactly one request", async () => {
  let calls = 0;
  const result = await collectGenerationResponse(initial, async (messages) => {
    calls++;
    assert.deepEqual(messages, initial);
    return response(complete);
  });
  assert.equal(calls, 1);
  assert.equal(result, complete);
});

test("truncated JSON resumes inside an escape sequence without losing source bytes", async () => {
  const cut = complete.indexOf('\\"Index') + 1;
  const prefix = complete.slice(0, cut);
  let calls = 0;
  const result = await collectGenerationResponse(initial, async (messages) => {
    calls++;
    if (calls === 1) return response(prefix, "max_tokens");
    assert.equal(messages[1].role, "assistant");
    assert.equal(messages[1].content, prefix);
    assert.equal(messages[2].role, "user");
    assert.match(String(messages[2].content), /Do not restart/);
    return response(complete.slice(cut));
  });
  assert.equal(calls, 2);
  assert.equal(result, complete);
  assert.deepEqual(JSON.parse(result), JSON.parse(complete));
  assert.deepEqual(initial, [{ role: "user", content: "Build a personal equipment tracker." }]);
});

test("a second continuation receives the entire accumulated JSON prefix", async () => {
  const cuts = [70, 150];
  let calls = 0;
  const result = await collectGenerationResponse(initial, async (messages) => {
    const index = calls++;
    if (index > 0) assert.equal(messages[1].content, complete.slice(0, cuts[index - 1]));
    return response(complete.slice(index === 0 ? 0 : cuts[index - 1], cuts[index]), index < 2 ? "max_tokens" : "end_turn");
  });
  assert.equal(calls, 3);
  assert.equal(result, complete);
});

test("a complete JSON object at the token limit does not trigger an unnecessary request", async () => {
  let calls = 0;
  assert.equal(await collectGenerationResponse(initial, async () => {
    calls++;
    return response(complete, "max_tokens");
  }), complete);
  assert.equal(calls, 1);
});

test("an output limit with no source text retries without an empty assistant message", async () => {
  let calls = 0;
  const result = await collectGenerationResponse(initial, async (messages) => {
    if (++calls === 1) return response("", "max_tokens");
    assert.equal(messages.length, 2);
    assert.equal(messages[1].role, "user");
    return response(complete);
  });
  assert.equal(result, complete);
  assert.equal(calls, 2);
});

test("continuations are bounded and never return unfinished code on exhaustion", async () => {
  let calls = 0;
  await assert.rejects(collectGenerationResponse(initial, async () => {
    calls++;
    return response('{"unfinished":"', "max_tokens");
  }), /still too large.*Nothing was deployed/);
  assert.equal(calls, MAX_GENERATION_RESPONSES);
});

test("empty or interrupted responses fail explicitly", async () => {
  await assert.rejects(collectGenerationResponse(initial, async () => response("")), /no app code/);
  await assert.rejects(collectGenerationResponse(initial, async () => response("Refused", "refusal")), /did not finish/);
  await assert.rejects(collectGenerationResponse(initial, async () => response('{"partial":', "stop_sequence")), /did not finish/);
});

test("oversized output and provider failures cannot become a reviewable draft", async () => {
  await assert.rejects(collectGenerationResponse(initial, async () => response("x".repeat(300001))), /source bundle is too large/);
  await assert.rejects(collectGenerationResponse(initial, async () => { throw new Error("Provider unavailable"); }), /Provider unavailable/);
});

test("raw-source phases continue only their assigned file, without requiring JSON or restarting source", async () => {
  const source = '<script>const greeting = "Café";\nfunction start(){return greeting;}</script>';
  const cut = 30;
  let calls = 0;
  const result = await collectGenerationResponse(initial, async messages => {
    if (++calls === 1) return response(source.slice(0, cut), "max_tokens");
    assert.equal(messages[1].content, source.slice(0, cut));
    assert.match(String(messages[2].content), /SAME source file/);
    assert.match(String(messages[2].content), /Do not repeat/);
    return response(source.slice(cut));
  }, "source");
  assert.equal(result, source);
  assert.equal(calls, 2);
});
