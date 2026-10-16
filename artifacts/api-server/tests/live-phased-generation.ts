// Optional billed regression: bundle with esbuild, then run with plain Node.
// The input is a local brief. No Google services, database saves or deployments.
import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { createAiClient } from "../src/lib/apps-script/ai-client";
import { generateApp } from "../src/lib/apps-script/generate";
import { createReviewDraft } from "../src/lib/apps-script/review";
import { GenerateAppsScriptResponse } from "@workspace/api-zod";

const inputPath = process.argv[2];
if (!inputPath) throw new Error("Pass the path of the project description.");
const outputDir = path.resolve("../../generated-artifacts/phased-generation");
await mkdir(outputDir, { recursive: true });
const description = await readFile(inputPath, "utf8");
const responses: unknown[] = [];
const client = createAiClient();
const prototype = Object.getPrototypeOf(client.messages);
const original = prototype.create;
const controller = new AbortController();
const timer = setTimeout(() => controller.abort(new Error("Live generation exceeded its 15-minute test deadline.")), 15 * 60_000);
prototype.create = async function (...args: Parameters<typeof client.messages.create>) {
  const message = await original.apply(this, args);
  const system = String((args[0] as { system?: string }).system ?? "");
  const phase = system.includes("CURRENT PHASE: Analyze") ? "plan"
    : system.includes("raw complete source") ? "source"
    : system.includes("CURRENT PHASE: Return ONLY JSON") ? "help"
    : system.includes("Repair ONLY") ? "help-repair" : "preparation";
  responses.push({ phase, message });
  await writeFile(path.join(outputDir, "responses.json"), JSON.stringify(responses));
  process.stdout.write(JSON.stringify({
    request: responses.length, phase, stop: message.stop_reason,
    outputTokens: message.usage?.output_tokens,
  }) + "\n");
  return message;
};
try {
  const app = await generateApp(description, "", undefined, undefined, undefined, controller.signal);
  const draft = GenerateAppsScriptResponse.parse(createReviewDraft("local-generation-regression", app));
  assert.ok(app.helpGuide && app.helpGuide.screenshotCount >= 3);
  const index = app.files.find(file => file.name === "Index")!.source;
  assert.ok(!index.includes("sl:include:"));
  assert.ok(app.files.some(file => file.name === "ScriptLaunchData"));
  await writeFile(path.join(outputDir, "app.json"), JSON.stringify(app));
  await writeFile(path.join(outputDir, "index.html"), index);
  process.stdout.write(JSON.stringify({
    result: "passed", title: app.title, inputCharacters: description.length,
    requests: responses.length, files: app.files.map(file => ({ name: file.name, characters: file.source.length })),
    screenshots: draft.helpGuide?.screenshotCount, googleWrites: 0, deployments: 0,
  }) + "\n");
} finally {
  clearTimeout(timer);
  prototype.create = original;
}
