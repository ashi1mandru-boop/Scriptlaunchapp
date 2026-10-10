// Optional, billed live-model smoke test. No Google credentials or writes.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright-core";
import { GenerateAppsScriptResponse } from "@workspace/api-zod";
import { generateApp } from "../src/lib/apps-script/generate";
import { createReviewDraft } from "../src/lib/apps-script/review";

const description = `Build a browser-local checklist named Studio Checklist. Support adding, editing, completing, and deleting items. Keep a maximum of 17 items, show a clear error when full, and persist in localStorage. No Google services, external calls, accounts, or emails beyond the platform's private Google deployment sign-in. Give all main features real visible controls.\n${
  "The team uses this simple checklist to organize small studio tasks. They need an understandable interface, clear labels, and a helpful empty state. ".repeat(450)
}\nFinal requirement: keep the exact 17-item maximum and all add/edit/delete controls.`;

const app = await generateApp(description, "");
const draft = GenerateAppsScriptResponse.parse(createReviewDraft("smoke-test-owner", app));
assert.equal(draft.inputProcessing?.condensed, true);
assert.ok(draft.inputProcessing!.inputTokenUpperBound <= draft.inputProcessing!.inputTokenBudget);
assert.ok(draft.inputProcessing!.preparedDescription.includes("17"));
assert.ok(draft.helpGuide!.stepCount >= 3);
const index = app.files.find((file) => file.name === "Index")!.source;
const manifest = JSON.parse(app.files.find((file) => file.name === "appsscript")!.source);
assert.deepEqual(manifest.webapp, { access: "MYSELF", executeAs: "USER_ACCESSING" });
await mkdir("../../generated-artifacts", { recursive: true });
await writeFile("../../generated-artifacts/generated-app-help.html", index);
await writeFile("../../generated-artifacts/generated-app-draft.json", JSON.stringify(draft));
const browser = await chromium.launch({
  executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
  headless: true, chromiumSandbox: true,
});
try {
  const context = await browser.newContext({ viewport: { width: 1180, height: 900 }, serviceWorkers: "block" });
  await context.route("**/*", (route) => route.request().url() === "https://smoke.invalid/" ?
    route.fulfill({ contentType: "text/html", body: index }) : route.abort());
  const page = await context.newPage();
  await page.goto("https://smoke.invalid/");
  const guide = page.locator("sl-help-guide");
  await guide.getByRole("button", { name: "Show help", exact: true }).click();
  await guide.getByRole("button", { name: "Next", exact: true }).click();
  await page.screenshot({ path: "../../generated-artifacts/generated-app-help-desktop.jpg", type: "jpeg", quality: 75 });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "../../generated-artifacts/generated-app-help-mobile.jpg", type: "jpeg", quality: 75 });
  console.log(JSON.stringify({
    title: app.title, originalCharacters: draft.inputProcessing!.originalCharacters,
    inputTokenUpperBound: draft.inputProcessing!.inputTokenUpperBound,
    condensedCharacters: draft.inputProcessing!.preparedDescription.length,
    helpSteps: draft.helpGuide!.stepCount, screenshots: draft.helpGuide!.screenshotCount,
    sourceCharacters: index.length, googleWrites: 0,
  }));
} finally { await browser.close(); }
