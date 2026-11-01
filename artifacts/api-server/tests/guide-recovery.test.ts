import assert from "node:assert/strict";
import { test } from "node:test";
import { attachHelpWithRecovery } from "../src/lib/apps-script/guide-recovery";
import { CapturePlanError, attachScreenshotHelp } from "../src/lib/apps-script/capture-help";
import { PRIVATE_MANIFEST, type GeneratedApp } from "../src/lib/apps-script/generate";
import { GeminiError } from "../src/lib/apps-script/ai-client";

const app: GeneratedApp = {
  title: "Vendor manager",
  files: [
    { name: "Code", type: "SERVER_JS", source: 'function doGet(){return HtmlService.createHtmlOutputFromFile("Index");}' },
    { name: "Index", type: "HTML", source: `<!doctype html><html><body>
      <button id="vendors-tab" onclick="setTimeout(()=>document.getElementById('vendors').hidden=false,150)">Vendors</button>
      <section id="vendors" hidden><h2>Vendors</h2><input id="vendor-name"><button id="save-vendor">Add vendor</button></section>
      <section id="orders"><h2>Orders</h2><p>No orders yet.</p></section>
    </body></html>` },
    { name: "appsscript", type: "JSON", source: JSON.stringify(PRIVATE_MANIFEST) },
  ],
};
const broken = [
  { title: "Add vendor", instruction: "Open Vendors, enter a name, then select Add vendor.", targetSelector: "#vendors",
    previewActions: [{ kind: "click", selector: "#add-vendor" }] },
  { title: "Orders", instruction: "Review orders in this section.", targetSelector: "#orders" },
];
const repaired = [
  { title: "Add vendor", instruction: "Open Vendors, enter a name, then select Add vendor.", targetSelector: "#vendors", revealSelector: "#vendors-tab" },
  { title: "Orders", instruction: "Review orders in this section.", targetSelector: "#orders" },
];
const reply = () => ({ stop_reason: "end_turn" as const, content: [{ type: "text" as const, text: JSON.stringify({ guideSteps: repaired }), citations: null }] });

test("valid guides do not spend a repair request", async () => {
  const result = await attachHelpWithRecovery(app, repaired, [], async () => { throw new Error("Unexpected repair"); }, async (sameApp) => sameApp);
  assert.equal(result, app);
});

test("AI authorization failures during help repair reach the route instead of being hidden as guide errors", async () => {
  const providerError = Object.assign(new Error("Provider authorization rejected"), { status: 401 });
  let captures = 0;
  await assert.rejects(attachHelpWithRecovery(app, [], [], async () => { throw providerError; },
    async sameApp => { captures++; return sameApp; }), error => error === providerError);
  assert.equal(captures, 0);
});

test("one repair receives exact original source and failing selectors without rewriting the app", async () => {
  let repairs = 0;
  let captures = 0;
  const result = await attachHelpWithRecovery(app, broken, [], async (input) => {
    repairs++;
    const request = JSON.parse(input);
    assert.equal(request.indexHtml, app.files[1].source);
    assert.match(request.captureError, /#add-vendor/);
    return reply();
  }, async (sameApp, steps) => {
    assert.equal(sameApp, app);
    if (++captures === 1) throw new CapturePlanError("Screenshot preparation control #add-vendor is missing or hidden.");
    assert.equal(steps[0].revealSelector, "#vendors-tab");
    return sameApp;
  });
  assert.equal(repairs, 1);
  assert.equal(captures, 2);
  assert.equal(result.files, app.files);
});

test("invalid initial guide metadata can be repaired before capture", async () => {
  let repairs = 0;
  let captures = 0;
  await attachHelpWithRecovery(app, [{ targetSelector: "bad" }], [], async () => { repairs++; return reply(); }, async (sameApp) => { captures++; return sameApp; });
  assert.equal(repairs, 1);
  assert.equal(captures, 1);
});

test("a second mismatch is bounded and cannot produce an unchecked draft", async () => {
  let repairs = 0;
  let captures = 0;
  await assert.rejects(attachHelpWithRecovery(app, broken, [], async () => { repairs++; return reply(); }, async () => {
    captures++; throw new CapturePlanError("Target still hidden");
  }), /after automatic repair.*No app was deployed/);
  assert.equal(repairs, 1);
  assert.equal(captures, 2);
});

test("help repair preserves quota and transport errors rather than spending more guide-repair calls", async () => {
  for (const failure of [new GeminiError(429, 60000, true), new GeminiError(503), new TypeError("Transport failed"),
    Object.assign(new Error("Cancelled"), { name: "AbortError" })]) {
    await assert.rejects(attachHelpWithRecovery(app, broken, [], async () => { throw failure; },
      async () => { throw new CapturePlanError("Missing #vendors"); }), error => error === failure);
  }
});

test("infrastructure and safety failures are never bypassed or retried as selector errors", async () => {
  for (const message of ["Chromium unavailable", "Screenshot examples cannot fill credential or file inputs.", "Image budget exceeded", "Browser script error"]) {
    let repairs = 0;
    await assert.rejects(attachHelpWithRecovery(app, repaired, [], async () => { repairs++; return reply(); }, async () => { throw new Error(message); }), (error: unknown) => error instanceof Error && error.message === message);
    assert.equal(repairs, 0);
  }
});

test("invalid, truncated, refused and failed repairs never trigger a second capture", async () => {
  for (const request of [
    async () => ({ ...reply(), stop_reason: "max_tokens" as const }),
    async () => ({ ...reply(), stop_reason: "refusal" as const }),
    async () => ({ ...reply(), content: [{ type: "text" as const, text: '{"guideSteps":[]}', citations: null }] }),
    async () => ({ ...reply(), content: [{ type: "text" as const, text: '{"cannotRepair":true}', citations: null }] }),
    async () => { throw new Error("Provider unavailable"); },
  ]) {
    let captures = 0;
    await assert.rejects(attachHelpWithRecovery(app, broken, [], request, async () => { captures++; throw new CapturePlanError("Missing"); }), /could not repair.*No app was deployed/);
    assert.equal(captures, 1);
  }
});

test("real capture recovers missing add-vendor and waits for asynchronous tab reveal", { timeout: 90000 }, async () => {
  let repairs = 0;
  const result = await attachHelpWithRecovery(app, broken, [], async () => { repairs++; return reply(); });
  assert.equal(repairs, 1);
  assert.equal(result.helpGuide?.screenshotCount, 3);
  assert.equal(result.helpGuide?.stepCount, 3);
  assert.equal((result.files[1].source.match(/data:image\/jpeg;base64/g) ?? []).length, 3);
  assert.ok(result.files[1].source.includes(app.files[1].source.match(/<section id="vendors"[\s\S]*?<\/section>/)![0]));
  assert.deepEqual(result.files[0], app.files[0]);
  assert.deepEqual(result.files[2], app.files[2]);
});

test("duplicate ids cannot be captured as a verified target", { timeout: 90000 }, async () => {
  const duplicate = { ...app, files: app.files.map((file) => file.name === "Index" ?
    { ...file, source: '<html><body><section id="vendors">One</section><section id="vendors">Two</section><section id="orders">Orders</section></body></html>' } : file) };
  await assert.rejects(attachScreenshotHelp(duplicate, repaired.map((step) => ({ ...step, revealSelector: undefined })), []), CapturePlanError);
});

test("browser script errors cannot be disguised as repairable screenshot mismatches", { timeout: 90000 }, async () => {
  const invalid = { ...app, files: app.files.map((file) => file.name === "Index" ?
    { ...file, source: '<html><body><section id="vendors">Vendors</section><section id="orders">Orders</section><script>const = ;</script></body></html>' } : file) };
  await assert.rejects(attachScreenshotHelp(invalid, repaired.map((step) => ({ ...step, revealSelector: undefined })), []), /browser script error/);
});
