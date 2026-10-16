import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { chromium, type Browser, type Page } from "playwright-core";
import { attachManageProject } from "../src/lib/apps-script/project-context";
import { attachSheetStorage } from "../src/lib/apps-script/sheet-storage";
import { attachScreenshotHelp, CapturePlanError, validateCaptureSteps } from "../src/lib/apps-script/capture-help";
import { GENERATION_SYSTEM } from "../src/lib/apps-script/generation-prompt";
import { helpFixture, multiTabApp, multiTabSteps, googleApp, googleSteps } from "./fixtures/complex-help";

// Observe the real DOM immediately before each REAL screenshot. No replacement
// image, server result, or relaxed capture policy is supplied by these tests.
function observeCapture(t: TestContext, observe: (page: Page) => Promise<void>, setup?: (page: Page) => void) {
  const launch = chromium.launch.bind(chromium);
  const browsers: Browser[] = [];
  t.mock.method(chromium, "launch", async (...args: Parameters<typeof launch>) => {
    const browser = await launch(...args);
    browsers.push(browser);
    const newContext = browser.newContext.bind(browser);
    t.mock.method(browser, "newContext", async (...args: Parameters<typeof newContext>) => {
      const context = await newContext(...args);
      const newPage = context.newPage.bind(context);
      t.mock.method(context, "newPage", async () => {
        const page = await newPage();
        setup?.(page);
        const screenshot = page.screenshot.bind(page);
        t.mock.method(page, "screenshot", async (...args: Parameters<typeof screenshot>) => {
          await observe(page);
          return screenshot(...args);
        });
        return page;
      });
      return context;
    });
    return browser;
  });
  return browsers;
}

async function state(page: Page) {
  return page.evaluate(() => {
    const target = Array.from(document.querySelectorAll<HTMLElement>("[id]")).find(el => el.style.outline);
    return {
      target: target?.id,
      text: target?.textContent,
      body: document.body.innerText,
      inputs: Array.from(document.querySelectorAll<HTMLInputElement>("input")).map(el => [el.id, el.value]),
      dialogs: Array.from(document.querySelectorAll<HTMLDialogElement>("dialog[open]")).map(el => el.id),
      fabricated: document.body.dataset.fabricated,
    };
  });
}

test("multi-tab forms capture revealed empty sections and real modal edit/delete states independently", { timeout: 90000 }, async t => {
  const snapshots: Awaited<ReturnType<typeof state>>[] = [];
  const browsers = observeCapture(t, async page => { snapshots.push(await state(page)); });
  const original = structuredClone(multiTabApp);
  const result = await attachScreenshotHelp(multiTabApp, validateCaptureSteps(multiTabSteps), []);
  assert.deepEqual(multiTabApp, original, "Capture must not change reviewed app source");
  assert.deepEqual(result.helpGuide, { stepCount: 6, screenshotCount: 6, previewOnly: true });
  assert.equal(snapshots.length, 6);
  assert.deepEqual(snapshots.map(s => s.target), [undefined, "details", "records", "edit-modal", "delete-modal", "records"]);
  assert.match(snapshots[2].body, /No projects yet/);
  assert.ok(!snapshots[2].body.includes("Example project"), "Each step starts from an empty state");
  assert.deepEqual(snapshots[3].dialogs, ["edit-modal"]);
  assert.deepEqual(snapshots[3].inputs.find(([id]) => id === "edited-name"), ["edited-name", "Updated example"]);
  assert.deepEqual(snapshots[4].dialogs, ["delete-modal"]);
  assert.match(snapshots[4].text!, /Delete this project/);
  assert.deepEqual(snapshots[5].dialogs, []);
  assert.match(snapshots[5].body, /Saved example/);
  assert.ok(browsers.every(browser => !browser.isConnected()));
  for (const file of original.files.filter(f => f.name !== "Index")) {
    assert.deepEqual(result.files.find(f => f.name === file.name), file);
  }
});

test("Google-backed captures show honest empty and failure states, never successful data or writes", { timeout: 90000 }, async t => {
  const snapshots: Awaited<ReturnType<typeof state>>[] = [];
  observeCapture(t, async page => { snapshots.push(await state(page)); });
  // The server source throws if anyone tries to execute it; capture uses only
  // the client and its failure-only bridge.
  const fixture = { ...googleApp, files: googleApp.files.map(file => file.name === "Code" ?
    { ...file, source: 'function loadRecords(){throw new Error("LIVE READ FORBIDDEN")} function saveRecord(){throw new Error("LIVE WRITE FORBIDDEN")}' } : file) };
  const result = await attachScreenshotHelp(fixture, googleSteps, [{ service: "Google Sheets", description: "Store records" }]);
  assert.equal(result.helpGuide?.screenshotCount, 3);
  assert.match(snapshots[0].body, /Google Sheets/);
  assert.match(snapshots[0].body, /not a Google sign-in screen/);
  for (const snapshot of snapshots.slice(1)) {
    assert.match(snapshot.body, /No live records loaded/);
    assert.match(snapshot.body, /Live Google data is unavailable/);
    assert.equal(snapshot.fabricated, undefined);
    assert.ok(!snapshot.body.includes("Successfully loaded"));
  }
  // Even an incorrectly planned save click must never reach a real server or
  // pretend to succeed. Normal generated plans must avoid this action entirely.
  await attachScreenshotHelp(fixture, [
    { ...googleSteps[0], previewActions: [{ kind: "fill", selector: "#name", value: "Example" }, { kind: "click", selector: "#save" }] },
    googleSteps[1],
  ], []);
  assert.ok(snapshots.slice(3).every(snapshot => snapshot.fabricated === undefined));
});

test("capture blocks external and loopback fetches, resources, frames, forms, popups and sockets", { timeout: 90000 }, async t => {
  let hits = 0;
  const server = createServer((_req, res) => { hits++; res.end("NETWORK MUST NOT RUN"); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const local = `http://127.0.0.1:${address.port}`;
  const fixture = helpFixture(`<!doctype html><html><body>
  <section id="status">Safe preview <span id="network"></span></section><section id="other">Other feature</section>
  <button id="probe">Test isolation</button>
  <form action="${local}/form" method="post"><button id="submit">Submit</button></form>
  <script>
  window.receivedLiveData=false;document.getElementById('probe').onclick=function(){
  Promise.all(['${local}/fetch','http://localhost:${address.port}/fetch','https://example.invalid/fetch'].map(url=>
    fetch(url).then(()=>{window.receivedLiveData=true;return 'ALLOWED'},()=> 'blocked'))).then(results=>{
      document.getElementById('network').textContent=results.join(',')});
  ['${local}/image','https://example.invalid/image'].forEach(src=>{var img=new Image();img.src=src;document.body.appendChild(img)});
  ['${local}/frame','https://example.invalid/frame'].forEach(src=>{var frame=document.createElement('iframe');frame.src=src;document.body.appendChild(frame)});
  try{new WebSocket('ws://127.0.0.1:${address.port}/socket')}catch(e){}
  try{new Worker('${local}/worker')}catch(e){}
  window.open('${local}/popup');};
  </script></body></html>`);
  const bodies: string[] = [];
  const violations: string[] = [];
  observeCapture(t, async page => {
    if (await page.locator("#status").count()) {
      await page.waitForFunction(() => document.getElementById("network")?.textContent === "blocked,blocked,blocked");
      assert.equal(await page.evaluate(() => (window as unknown as { receivedLiveData: boolean }).receivedLiveData), false);
      assert.equal(page.url(), "https://scriptlaunch-preview.invalid/app");
      assert.equal(page.context().pages().length, 1, "Generated popups are closed");
      bodies.push(await page.locator("body").innerText());
    }
  }, page => {
    page.on("console", msg => { if (msg.text().includes("Content Security Policy")) violations.push(msg.text()); });
  });
  await attachScreenshotHelp(fixture, [
    { title: "Preview", instruction: "Inspect the safe preview.", targetSelector: "#status", previewActions: [{ kind: "click", selector: "#probe" }] },
    { title: "Other", instruction: "Inspect the other feature.", targetSelector: "#other", previewActions: [{ kind: "click", selector: "#probe" }] },
  ], []);
  assert.equal(bodies.length, 2);
  // Chromium can leave a blocked form navigation pending. It must fail closed
  // within the deadline rather than weakening form-action to obtain an image.
  await assert.rejects(attachScreenshotHelp(fixture, [
    { title: "Submit", instruction: "Review the form.", targetSelector: "#status", previewActions: [{ kind: "click", selector: "#submit" }] },
    { title: "Other", instruction: "Inspect the other feature.", targetSelector: "#other" },
  ], [], { timeoutMs: 10000 }), (error: unknown) =>
    error instanceof CapturePlanError || (error instanceof Error && /capture timed out/.test(error.message)));
  for (const directive of ["connect-src", "img-src", "frame-src", "form-action"]) {
    assert.ok(violations.some(message => message.includes(directive)), `${directive} is enforced by Chromium`);
  }
  assert.equal(hits, 0, "No local HTTP service is contacted");
});

test("capture rejects credential and file filling as safety errors, not recoverable selector mismatches", { timeout: 90000 }, async t => {
  let inputEvents = 0;
  observeCapture(t, async page => {
    await page.exposeFunction("recordInput", () => { inputEvents++; });
    await page.addInitScript(() => {
      document.addEventListener("input", () => { void (window as unknown as { recordInput: () => Promise<void> }).recordInput(); });
    });
  });
  for (const markup of [
    '<input id="field" type="password">',
    '<textarea id="field" name="oauth_token"></textarea>',
    '<input id="field" name="credential">',
    '<input id="field" name="api-key">',
    '<input id="field" autocomplete="current-password">',
    '<input id="field" type="file">',
  ]) {
    await assert.rejects(attachScreenshotHelp(helpFixture(`<html><body><section id="form">${markup}</section><section id="other">Other</section></body></html>`), [
      { title: "Form", instruction: "Review the form.", targetSelector: "#form", previewActions: [{ kind: "fill", selector: "#field", value: "NOT A REAL CREDENTIAL" }] },
      { title: "Other", instruction: "Other feature.", targetSelector: "#other" },
    ], []), (error: unknown) => error instanceof Error && !(error instanceof CapturePlanError) && /cannot fill credential or file inputs/.test(error.message), markup);
  }
  assert.equal(inputEvents, 0, "Safety checks must run before any value is filled");
});

test("capture deadline closes Chromium, reports timeout distinctly and releases the capture queue", { timeout: 90000 }, async t => {
  const browsers = observeCapture(t, async () => {});
  const fixture = helpFixture('<html><body><section id="ready">Ready</section><section id="never" hidden>Never appears</section></body></html>');
  const steps = [
    { title: "Wait", instruction: "Wait for a section.", targetSelector: "#never" },
    { title: "Ready", instruction: "Inspect ready section.", targetSelector: "#ready" },
  ];
  for (const timeoutMs of [0, -1, 60001, NaN]) {
    assert.throws(() => attachScreenshotHelp(fixture, steps, [], { timeoutMs }), /deadline/);
  }
  const start = Date.now();
  const timed = attachScreenshotHelp(fixture, steps, [], { timeoutMs: 1000 });
  const queued = attachScreenshotHelp(helpFixture('<html><body><section id="ready">Ready</section></body></html>'),
    steps.map(step => ({ ...step, targetSelector: "#ready" })), []);
  await assert.rejects(timed, (error: unknown) => error instanceof Error && !(error instanceof CapturePlanError) && /capture timed out/.test(error.message));
  assert.ok(Date.now() - start < 10000, "Deadline is bounded, including browser shutdown");
  assert.equal((await queued).helpGuide?.screenshotCount, 3);
  assert.equal(browsers.length, 2);
  assert.ok(browsers.every(browser => !browser.isConnected()));
});

test("complex guide remains responsive with mouse, keyboard, completion, close and reopen navigation", { timeout: 90000 }, async t => {
  const pageErrors: string[] = [];
  observeCapture(t, async () => {}, page => { page.on("pageerror", error => pageErrors.push(error.message)); });
  const previousUrl = process.env.SCRIPTLAUNCH_PUBLIC_URL;
  process.env.SCRIPTLAUNCH_PUBLIC_URL = "https://launcher.example.test/";
  let managed;
  try { managed = attachManageProject(multiTabApp, "layout-regression"); }
  finally {
    if (previousUrl === undefined) delete process.env.SCRIPTLAUNCH_PUBLIC_URL;
    else process.env.SCRIPTLAUNCH_PUBLIC_URL = previousUrl;
  }
  const app = await attachScreenshotHelp(attachSheetStorage(managed), multiTabSteps, []).catch(error => {
    throw new Error(`${error.message}; browser details: ${pageErrors.join("; ")}`);
  });
  const html = app.files.find(file => file.name === "Index")!.source;
  const browser = await chromium.launch({
    executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(), headless: true, chromiumSandbox: true,
  });
  try {
    const context = await browser.newContext({ serviceWorkers: "block" });
    await context.route("**/*", route => route.request().url() === "https://guide.invalid/" ?
      route.fulfill({ contentType: "text/html", body: html, headers: { "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:" } }) : route.abort());
    const page = await context.newPage();
    for (const width of [320, 390, 900]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("https://guide.invalid/");
      const guide = page.locator("sl-help-guide");
      const toggle = guide.locator(".bar button");
      assert.equal(await guide.evaluate(el => el.parentElement?.id), "sl-project-tools", "All project controls share one toolbar");
      assert.equal(await guide.evaluate(el => getComputedStyle(el).position), "static");
      assert.equal(await toggle.textContent(), "Help");
      const helpPosition = (await toggle.boundingBox())!;
      assert.ok(helpPosition.y >= 0 && helpPosition.y <= 160, "Help stays in the wrapping top toolbar");
      assert.ok(helpPosition.x > width / 2 && helpPosition.x + helpPosition.width <= width, "Help stays in the top-right corner");
      assert.equal(await guide.locator(".bar h2, .bar p").count(), 0, "No space-consuming help banner");
      const managePosition = (await page.getByRole("link", { name: "Manage Project" }).boundingBox())!;
      const sheetPosition = (await page.locator("sl-sheet-link").getByRole("button").boundingBox())!;
      const rectangles = [helpPosition, managePosition, sheetPosition];
      for (let i = 0; i < rectangles.length; i++) {
        const a = rectangles[i];
        assert.ok(a.x >= 0 && a.x + a.width <= width, "Every control stays inside the viewport");
        for (const b of rectangles.slice(i + 1)) {
          assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y,
            "Manage Project, Sheet and Help must never overlap");
        }
      }
      const toolbar = (await page.locator("#sl-project-tools").boundingBox())!;
      const content = (await page.locator("#details").boundingBox())!;
      assert.ok(content.y >= toolbar.y + toolbar.height, "Toolbar reserves space above the app");
      assert.equal(await toggle.getAttribute("aria-expanded"), "false");
      assert.equal(await guide.getByRole("dialog").count(), 0);
      const bannerHeight = (await guide.locator(".banner").boundingBox())!.height;
      await toggle.click();
      assert.equal(await toggle.getAttribute("aria-expanded"), "true");
      assert.equal(await guide.getByRole("dialog").isVisible(), true);
      assert.equal(await guide.locator("dialog").evaluate(el => el.matches(":modal")), true);
      assert.equal((await guide.locator(".banner").boundingBox())!.height, bannerHeight, "Help must not expand the app layout");
      const popupBounds = (await guide.getByRole("dialog").boundingBox())!;
      assert.ok(popupBounds.x >= 0 && popupBounds.x + popupBounds.width <= width);
      assert.ok(popupBounds.y >= 0 && popupBounds.y + popupBounds.height <= 844);
      assert.equal(await page.evaluate(() => document.documentElement.style.overflow), "hidden");
      await guide.locator(".nav button").last().focus();
      await page.keyboard.press("Tab");
      assert.equal(await guide.locator(".popup-head button").evaluate(el => el.matches(":focus")), true, "Tab stays inside the popup");
      assert.equal(await guide.getByRole("button", { name: "Back", exact: true }).isDisabled(), true);
      for (let i = 0; i < 6; i++) {
        assert.equal(await guide.getByRole("status").textContent(), `Step ${i + 1} of 6`);
        assert.equal(await guide.locator('[aria-current="step"]').textContent(), String(i + 1));
        await guide.locator("img").evaluate((img: HTMLImageElement) => img.decode());
        const image = await guide.locator("img").boundingBox();
        const buttons = await guide.locator(".nav button").all();
        assert.ok(image && image.x >= 0 && image.x + image.width <= width);
        for (const button of buttons) {
          const bounds = await button.boundingBox();
          assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width && bounds.height >= 40);
        }
        if (i === 0) {
          const columns = await guide.locator(".step").evaluate(el => getComputedStyle(el).gridTemplateColumns.split(" ").length);
          assert.equal(columns, width <= 640 ? 1 : 2);
        }
        if (i < 5) await guide.getByRole("button", { name: "Next", exact: true }).click();
      }
      await guide.getByRole("button", { name: "Back", exact: true }).click();
      await guide.getByRole("heading", { level: 3 }).press("ArrowLeft");
      assert.equal(await guide.getByRole("status").textContent(), "Step 4 of 6");
      await guide.getByRole("heading", { level: 3 }).press("ArrowRight");
      await guide.getByRole("button", { name: "Next", exact: true }).click();
      await guide.getByRole("button", { name: "Finish", exact: true }).click();
      assert.equal(await guide.getByRole("status").textContent(), "Guide complete");
      await guide.getByRole("button", { name: "Close help", exact: true }).click();
      assert.equal(await guide.locator("#panel").isVisible(), false);
      await guide.getByRole("button", { name: "Reopen help", exact: true }).click();
      assert.equal(await guide.getByRole("status").textContent(), "Guide complete");
      await guide.getByRole("button", { name: "Restart guide", exact: true }).click();
      assert.equal(await guide.getByRole("status").textContent(), "Step 1 of 6");
      await guide.getByRole("heading", { level: 3 }).press("Escape");
      assert.equal(await guide.getByRole("dialog").count(), 0);
      assert.equal(await page.evaluate(() => document.documentElement.style.overflow), "");
      assert.equal(await guide.locator("#panel").isVisible(), false);
      assert.equal(await guide.getByRole("button", { name: "Show help", exact: true }).evaluate(el => el.matches(":focus")), true);
      await toggle.click();
      await page.mouse.click(1, 1);
      assert.equal(await guide.getByRole("dialog").count(), 0, "Tapping outside closes the popup");
      assert.equal(await page.evaluate(() => document.documentElement.style.overflow), "");
      assert.equal(await page.locator("#row").isHidden(), true, "Guide navigation must not replay preview app actions");
    }
  } finally { await browser.close(); }
});

test("plans bound preview actions and retain honest Google and per-step navigation requirements", () => {
  for (const invalid of [
    { revealSelector: "button" },
    { previewActions: Array.from({ length: 7 }, () => ({ kind: "click", selector: "#add" })) },
    { previewActions: [{ kind: "fill", selector: "#project", value: "x".repeat(121) }] },
    { previewActions: [{ kind: "navigate", selector: "#project" }] },
    { previewActions: [{ kind: "click", selector: "https://example.invalid" }] },
  ]) {
    assert.throws(() => validateCaptureSteps([{ ...multiTabSteps[0], ...invalid }, multiTabSteps[1]]));
  }
  assert.match(GENERATION_SYSTEM, /fresh empty preview/);
  assert.match(GENERATION_SYSTEM, /revealSelector BEFORE any actions/);
  assert.match(GENERATION_SYSTEM, /DO NOT fabricate successful server results/);
  assert.match(GENERATION_SYSTEM, /Never request account credentials or real external\/Google actions/);
});
