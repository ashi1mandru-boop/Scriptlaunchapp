import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright-core";
import { DeployAppsScriptBody, GenerateAppsScriptBody, GenerateAppsScriptResponse } from "@workspace/api-zod";
import { chunkText, prepareGenerationInput, inputTokenUpperBound, GENERATION_INPUT_BUDGET } from "../src/lib/apps-script/prepare-input";
import { attachScreenshotHelp, validateCaptureSteps } from "../src/lib/apps-script/capture-help";
import { renderHelpGuide } from "../src/lib/apps-script/help-template";
import { createReviewDraft, validateReviewDraft } from "../src/lib/apps-script/review";
import { PRIVATE_MANIFEST, type GeneratedApp } from "../src/lib/apps-script/generate";

test("long Unicode text is chunked completely without splitting codepoints or dropping the end", () => {
  const original = "🙂कर्म Requirements: roles 17, retention 31 days.\n".repeat(1300);
  const chunks = chunkText(original);
  assert.ok(chunks.length > 1);
  assert.equal(chunks.join(""), original);
  assert.ok(chunks.every((chunk) => Buffer.byteLength(chunk) <= 16000 && !chunk.includes("\ufffd")));
});

test("short briefs keep exact requirements without invoking summarization", async () => {
  const text = "Build a checklist with add, edit, delete; limit 17 items.";
  const result = await prepareGenerationInput(text, "", async () => { throw new Error("not called"); });
  assert.equal(result.description, text);
  assert.equal(result.inputProcessing.condensed, false);
  assert.ok(result.inputProcessing.inputTokenUpperBound <= GENERATION_INPUT_BUDGET);
});

test("long input preserves first and last requirements and keeps references separate", async () => {
  const description = `REQ_FIRST: administrators edit.\n${"Repeated explanation. ".repeat(2400)}\nREQ_LAST: visitors only view; retention 31 days.`;
  const references = `REF_ONLY: spreadsheet has 17 rows.\n${"Reference data. ".repeat(4000)}`;
  const result = await prepareGenerationInput(description, references, async (text, _budget, kind) => {
    const facts = [...text.matchAll(/(?:REQ_FIRST|REQ_LAST|REF_ONLY):[^.\n]*[.]?/g)].map((m) => m[0]);
    return facts.join("\n") || (kind === "description" ? "Repeated project context." : "Repeated reference data.");
  });
  assert.ok(result.description.includes("REQ_FIRST"));
  assert.ok(result.description.includes("REQ_LAST"));
  assert.ok(result.references.includes("REF_ONLY"));
  assert.ok(!result.description.includes("REF_ONLY"));
  assert.equal(result.inputProcessing.condensed, true);
  assert.equal(result.inputProcessing.originalCharacters, description.length);
  assert.equal(result.inputProcessing.countMethod, "conservative-utf8");
  assert.ok(inputTokenUpperBound(result.description, result.references) <= GENERATION_INPUT_BUDGET);
});

test("oversized input and summaries fail explicitly instead of cutting off requirements", async () => {
  assert.equal(GenerateAppsScriptBody.safeParse({ description: "x".repeat(150000) }).success, true);
  assert.equal(GenerateAppsScriptBody.safeParse({ description: "x".repeat(200001) }).success, false);
  await assert.rejects(prepareGenerationInput("x".repeat(200001), ""), /200,000/);
  await assert.rejects(prepareGenerationInput("x".repeat(80000), "", async () => "x".repeat(20000)), /budget/);
});

test("help targets and image inputs are validated, not silently replaced", () => {
  assert.throws(() => validateCaptureSteps([]), /help steps/);
  assert.throws(() => validateCaptureSteps([
    { title: "First", instruction: "Instructions", targetSelector: "script" },
    { title: "Second", instruction: "Instructions", targetSelector: "#second" },
  ]), /invalid/);
  assert.throws(() => renderHelpGuide("Bad screenshot", [{ title: "X", instruction: "X", imageAlt: "X", imageDataUrl: "https://example.com/image.jpg" }]), /captured screenshot/);
});

test("real captures produce an embedded guide with working navigation and signed metadata", { timeout: 90000 }, async () => {
  const fixture: GeneratedApp = {
    title: 'Local checklist </script><img src=x onerror="window.injected=1">',
    files: [
      { name: "Code", type: "SERVER_JS", source: 'function doGet(){return HtmlService.createHtmlOutputFromFile("Index");}' },
      { name: "Index", type: "HTML", source: `<!doctype html><html><body>
      <h1>Local checklist</h1><section id="add"><label>Item <input id="item"></label><button id="add-button">Add item</button></section>
      <section id="list"><h2>Your items</h2><p>No items yet.</p><div id="edit-controls" hidden>Edit and delete item</div></section>
      <script>document.getElementById('add-button').onclick=function(){document.getElementById('edit-controls').hidden=false};
      fetch('http://127.0.0.1:9999/should-not-run').catch(function(){});</script></body></html>` },
      { name: "appsscript", type: "JSON", source: JSON.stringify(PRIVATE_MANIFEST) },
    ],
    inputProcessing: (await prepareGenerationInput("Build a checklist with add and delete.", "")).inputProcessing,
  };
  const result = await attachScreenshotHelp(fixture, [
    { title: "Add an item", instruction: "Type your item and choose Add item.", targetSelector: "#add" },
    { title: "Review items", instruction: "Your items appear in this section.", targetSelector: "#edit-controls",
      previewActions: [{ kind: "fill", selector: "#item", value: "Example item" }, { kind: "click", selector: "#add-button" }] },
  ], []);
  assert.deepEqual(result.helpGuide, { stepCount: 3, screenshotCount: 3, previewOnly: true });
  const html = result.files.find((f) => f.name === "Index")!.source;
  assert.ok(html.includes("<sl-help-guide"));
  assert.equal((html.match(/data:image\/jpeg;base64/g) || []).length, 3);
  assert.ok(html.includes("Sign in and review permissions"));
  assert.ok(html.includes("authorization checklist"));
  assert.deepEqual(result.files.find((f) => f.name === "appsscript"), fixture.files[2]);
  // Hostile test title is intentionally trimmed just as generation trims titles.
  result.title = result.title.slice(0, 80);
  const draft = createReviewDraft("same-owner", result);
  const parsed = DeployAppsScriptBody.parse({ approved: true, draft: JSON.parse(JSON.stringify(GenerateAppsScriptResponse.parse(draft))) });
  const restored = { ...parsed.draft, expiresAt: parsed.draft.expiresAt.toISOString() };
  assert.doesNotThrow(() => validateReviewDraft("same-owner", restored));
  const tampered = structuredClone(restored);
  tampered.inputProcessing!.preparedDescription = "Different requirements";
  assert.throws(() => validateReviewDraft("same-owner", tampered), /changed/);
  const changedHelp = structuredClone(restored);
  changedHelp.helpGuide!.stepCount = 4;
  assert.throws(() => validateReviewDraft("same-owner", changedHelp), /changed/);

  const browser = await chromium.launch({
    executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, chromiumSandbox: true,
  });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
    await context.route("**/*", (route) => route.request().url() === "https://test.invalid/" ?
      route.fulfill({ contentType: "text/html", body: html, headers: { "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'" } }) : route.abort());
    const page = await context.newPage();
    await page.goto("https://test.invalid/");
    assert.equal(await page.evaluate(() => (window as unknown as { injected?: number }).injected), undefined);
    const guide = page.locator("sl-help-guide");
    await guide.getByRole("button", { name: "Show help", exact: true }).click();
    assert.equal(await guide.getByRole("status").textContent(), "Step 1 of 3");
    const image = guide.locator("img");
    await image.waitFor();
    assert.ok(await image.evaluate((img) => (img as HTMLImageElement).complete && (img as HTMLImageElement).naturalWidth > 0));
    await guide.getByRole("button", { name: "Next", exact: true }).click();
    assert.equal(await guide.getByRole("heading", { level: 3 }).textContent(), "Add an item");
    await guide.getByRole("button", { name: "Back", exact: true }).click();
    assert.equal(await guide.getByRole("status").textContent(), "Step 1 of 3");
    await guide.getByRole("button", { name: "Next", exact: true }).click();
    await guide.getByRole("button", { name: "Next", exact: true }).click();
    await guide.getByRole("button", { name: "Finish", exact: true }).click();
    assert.equal(await guide.getByRole("status").textContent(), "Guide complete");
    await guide.getByRole("button", { name: "Restart guide", exact: true }).click();
    assert.equal(await guide.getByRole("status").textContent(), "Step 1 of 3");
    const bounds = await guide.boundingBox();
    assert.ok(bounds && bounds.width <= 390);
  } finally { await browser.close(); }
});
