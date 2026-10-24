import { execFileSync } from "node:child_process";
import { chromium, type Page } from "playwright-core";
import pLimit from "p-limit";
import { renderHelpGuide, type HelpGuideStep } from "./help-template";
import { hasEditablePublicSheet, isPublicApp } from "./sheet-storage";
import type { GeneratedApp } from "./generate";

export interface CaptureStep {
  title: string;
  instruction: string;
  targetSelector: string;
  revealSelector?: string | null;
  previewActions?: { kind: "click" | "fill"; selector: string; value?: string }[];
}

const captureLimit = pLimit(1);
const PREVIEW_URL = "https://scriptlaunch-preview.invalid/app";
const PREVIEW_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; frame-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'";
const SELECTOR = /^#[A-Za-z][A-Za-z0-9_-]{0,80}$/;
const MAX_IMAGE_BYTES = 60000;

// Only guide/control mismatches are recoverable. Browser infrastructure,
// privacy-policy failures and bundle limits must never be silently bypassed.
export class CapturePlanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CapturePlanError";
  }
}

async function visibleControl(page: Page, selector: string, purpose: string) {
  const control = page.locator(selector);
  try {
    await control.waitFor({ state: "visible", timeout: 2500 });
    if (await control.count() !== 1) throw new Error("Selector is not unique");
  } catch {
    throw new CapturePlanError(`${purpose} ${selector} is missing, hidden, or not unique.`);
  }
  return control;
}

export function validateCaptureSteps(value: unknown): CaptureStep[] {
  if (!Array.isArray(value) || value.length < 2 || value.length > 5) throw new Error("The generated app is missing its app-specific help steps.");
  return value.map((entry) => {
    if (!entry || typeof entry !== "object") throw new Error("Invalid generated help step.");
    const item = entry as Record<string, unknown>;
    if (typeof item.title !== "string" || !item.title.trim() || item.title.length > 120 ||
        typeof item.instruction !== "string" || !item.instruction.trim() || item.instruction.length > 1500 ||
        typeof item.targetSelector !== "string" || !SELECTOR.test(item.targetSelector) ||
        (item.revealSelector != null && (typeof item.revealSelector !== "string" || !SELECTOR.test(item.revealSelector)))) {
      throw new Error("The generated help instructions or screenshot targets are invalid.");
    }
    if (item.previewActions != null && (!Array.isArray(item.previewActions) || item.previewActions.length > 6)) {
      throw new Error("The screenshot preparation contains too many actions.");
    }
    const previewActions = ((item.previewActions ?? []) as unknown[]).map((action): NonNullable<CaptureStep["previewActions"]>[number] => {
      if (!action || typeof action !== "object") throw new Error("Invalid screenshot preparation action.");
      const a = action as Record<string, unknown>;
      if ((a.kind !== "click" && a.kind !== "fill") || typeof a.selector !== "string" || !SELECTOR.test(a.selector) ||
          (a.kind === "fill" && (typeof a.value !== "string" || a.value.length > 120))) {
        throw new Error("Invalid screenshot preparation action.");
      }
      return { kind: a.kind, selector: a.selector, value: a.value as string | undefined };
    });
    return {
      title: item.title, instruction: item.instruction, targetSelector: item.targetSelector,
      revealSelector: item.revealSelector as string | null | undefined,
      previewActions,
    };
  });
}

function escapeText(text: string) {
  return text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

export function authenticationInstructions(capabilities: { service: string; description: string }[], publicDemo = false, editableSheet = true) {
  if (publicDemo) return "Visitors can open this public demo without Google sign-in. The app runs as its deploying owner. Before sharing, the OWNER must open the Apps Script editor, select initializeProjectData, click Run and approve Google's permissions once. " + (editableSheet
    ? "New data sheets use General access: Anyone with the link — Editor. Anyone with the link can view, edit or delete sheet contents; you remain Owner. Existing sheets keep their current sharing. "
    : "This creates the project's dedicated data sheet and makes it viewable by anyone with its link, not directly editable. ") + "Use Open Google Sheet to review stored records. All visitor data is shared publicly; use demo data only. Never enter passwords, OAuth tokens or sensitive information. If setup fails, ask the owner to check account sharing restrictions and enable the Drive API if using a standard Cloud project. Visitors should not authorize with their own Google account.";
  const services = capabilities.map((c) => c.service).join(", ");
  return `Open the deployed link and sign in directly on Google's page with the account that owns this private app. Other accounts cannot use it by default. ${
    services ? `This app may use ${services}. Google may ask for additional permissions on first use; review them and continue only if you trust the requested access.` :
    "No Google service usage was detected in the generated code. Google sign-in may still be required to open the private deployment; service detection is not a security audit."
  } Never type your Google password or OAuth token into this app. If access is denied, check the signed-in account; if permission is denied, contact the owner rather than widening access.`;
}

function authenticationPreview(title: string, instruction: string, publicDemo = false, editableSheet = true) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;background:#f3f5ef;font:17px/1.7 system-ui;color:#244237;padding:38px}
article{max-width:700px;margin:auto;padding:32px;border:1px solid #cddbd0;border-radius:18px;background:white}
h1{font-size:27px;line-height:1.3}p{margin:16px 0}small{color:#607569}b{color:#245c4b}
</style></head><body><article><small>${escapeText(title)} · First-time setup</small>
<h1>${publicDemo ? "Public demo and project data" : "Google account and permissions"}</h1><p>${escapeText(instruction)}</p>
<p><b>${publicDemo ? "No visitor Google sign-in. Runs as the deploying owner. " + (editableSheet ? "New sheets: Anyone with the link — Editor." : "Data sheet is viewable by link.") : "Private by default. Runs as the accessing user."}</b></p>
<small>Authorization checklist—not a Google sign-in screen. ${publicDemo ? "Only the owner performs initial setup on Google's own page." : "Complete sign-in on Google's own page."}</small></article></body></html>`;
}

async function screenshot(page: Page) {
  for (const quality of [65, 45, 25]) {
    const image = await page.screenshot({ type: "jpeg", quality, timeout: 5000, animations: "disabled" });
    if (image.byteLength <= MAX_IMAGE_BYTES) return `data:image/jpeg;base64,${image.toString("base64")}`;
  }
  throw new Error("A help screenshot exceeded the image budget. Please use a simpler app interface.");
}

export function attachScreenshotHelp(app: GeneratedApp, steps: CaptureStep[], capabilities: { service: string; description: string }[], options: { timeoutMs?: number; signal?: AbortSignal } = {}) {
  // Callers can tighten, but never extend, the production capture budget.
  const timeoutMs = options.timeoutMs ?? 60000;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60000) throw new Error("Invalid help capture deadline.");
  return captureLimit(async (): Promise<GeneratedApp> => {
    options.signal?.throwIfAborted();
    const index = app.files.find((file) => file.name === "Index" && file.type === "HTML");
    if (!index) throw new Error("The app has no Index interface to screenshot.");
    let executablePath: string;
    try { executablePath = execFileSync("which", ["chromium"], { encoding: "utf8", timeout: 5000 }).trim(); }
    catch { throw new Error("Screenshot capture is unavailable: install the Chromium system dependency before generating apps."); }
    const browser = await chromium.launch({
      executablePath,
      headless: true,
      chromiumSandbox: true,
      timeout: 20000,
      args: ["--disable-dev-shm-usage"],
    });
    let timedOut = false;
    const deadline = setTimeout(() => { timedOut = true; void browser.close().catch(() => {}); }, timeoutMs);
    deadline.unref();
    const abortCapture = () => { void browser.close().catch(() => {}); };
    options.signal?.addEventListener("abort", abortCapture, { once: true });
    try {
      options.signal?.throwIfAborted();
      const context = await browser.newContext({
        viewport: { width: 900, height: 640 }, deviceScaleFactor: 1,
        serviceWorkers: "block", acceptDownloads: false,
      });
      let previewHtml = "";
      await context.route("**/*", (route) => {
        const request = route.request();
        // Only the synthetic main document is served. No generated code can
        // contact Google, localhost, metadata services, CDNs, or other hosts.
        if (request.url() === PREVIEW_URL && request.isNavigationRequest() && request.frame() === page.mainFrame() && request.method() === "GET") {
          return route.fulfill({ status: 200, contentType: "text/html", headers: { "Content-Security-Policy": PREVIEW_CSP }, body: previewHtml });
        }
        return route.abort("blockedbyclient");
      });
      const page = await context.newPage();
      const scriptErrors: Error[] = [];
      page.on("pageerror", (error) => { scriptErrors.push(error); });
      page.setDefaultTimeout(2500);
      page.on("dialog", (dialog) => { void dialog.dismiss(); });
      context.on("page", (popup) => { if (popup !== page) void popup.close(); });
      await page.addInitScript(() => {
        // Never execute server functions or fabricate their results in previews.
        const bridge = (failure?: (error: { message: string }) => void): object => new Proxy({}, {
          get: (_target, name) => {
            if (name === "then") return undefined;
            if (name === "withFailureHandler") return (handler: typeof failure) => bridge(handler);
            if (name === "withSuccessHandler" || name === "withUserObject") return () => bridge(failure);
            return () => {
              if (failure) queueMicrotask(() => failure({ message: "Live Google data is unavailable in this safe screenshot preview." }));
            };
          },
        });
        Object.defineProperty(globalThis, "google", { value: { script: { run: bridge() } }, writable: false });
      });
      const publicDemo = isPublicApp(app);
      const editableSheet = hasEditablePublicSheet(app);
      const instruction = authenticationInstructions(capabilities, publicDemo, editableSheet);
      previewHtml = authenticationPreview(app.title, instruction, publicDemo, editableSheet);
      await page.goto(PREVIEW_URL, { waitUntil: "load", timeout: 5000 });
      const guide: HelpGuideStep[] = [{
        title: publicDemo ? "Public demo and owner setup" : "Sign in and review permissions",
        instruction,
        imageDataUrl: await screenshot(page),
        imageAlt: "Google account and permissions checklist for this app",
        caption: "Screenshot of the authorization checklist. This is not Google's sign-in or consent screen.",
      }];
      for (const step of steps) {
        previewHtml = index.source;
        scriptErrors.length = 0;
        // Every screenshot starts from the same blank browser-local state.
        await page.evaluate(() => {
          const storage = globalThis as unknown as { localStorage: { clear(): void }; sessionStorage: { clear(): void } };
          storage.localStorage.clear(); storage.sessionStorage.clear();
        });
        await page.goto(PREVIEW_URL, { waitUntil: "load", timeout: 5000 });
        if (scriptErrors.length) throw new Error("The generated interface has a browser script error. Generate again; no app was deployed.");
        if (step.revealSelector) {
          const reveal = await visibleControl(page, step.revealSelector, "Help navigation target");
          try { await reveal.click({ timeout: 2500, noWaitAfter: true }); }
          catch { throw new CapturePlanError(`Help navigation target ${step.revealSelector} cannot be clicked.`); }
        }
        for (const action of step.previewActions ?? []) {
          const control = await visibleControl(page, action.selector, "Screenshot preparation control");
          if (action.kind === "fill") {
            const safeInput = await control.evaluate((element) => {
              const input = element as unknown as { tagName: string; type?: string; name?: string; id?: string; autocomplete?: string };
              return ["INPUT", "TEXTAREA"].includes(input.tagName) &&
                !["password", "file", "hidden"].includes(input.type ?? "") &&
                !/password|credential|token|secret|api[-_]?key/i.test(`${input.name ?? ""} ${input.id ?? ""} ${input.autocomplete ?? ""}`);
            });
            if (!safeInput) throw new Error("Screenshot examples cannot fill credential or file inputs.");
            try { await control.fill(action.value!); }
            catch { throw new CapturePlanError(`Screenshot preparation control ${action.selector} cannot be filled.`); }
          } else {
            try { await control.click({ timeout: 2500, noWaitAfter: true }); }
            catch { throw new CapturePlanError(`Screenshot preparation control ${action.selector} cannot be clicked.`); }
          }
        }
        if (scriptErrors.length) throw new Error("The generated interface has a browser script error. Generate again; no app was deployed.");
        const target = await visibleControl(page, step.targetSelector, `Help step "${step.title}" target`);
        await target.scrollIntoViewIfNeeded();
        await target.evaluate((element) => { (element as unknown as { style: { outline: string } }).style.outline = "3px solid #df785b"; });
        guide.push({
          title: step.title, instruction: step.instruction,
          imageDataUrl: await screenshot(page),
          imageAlt: `${app.title}: ${step.title}`,
          caption: "Actual app interface in an isolated preview. The highlighted control is used in this step; example inputs are temporary and live Google data is not loaded.",
        });
      }
      const banner = renderHelpGuide(app.title, guide);
      const source = /<body\b[^>]*>/i.test(index.source) ?
        index.source.replace(/<body\b[^>]*>/i, (body) => `${body}\n${banner}`) :
        `${banner}\n${index.source}`;
      if (source.length > 1000000) throw new Error("The app and its screenshot guide exceeded the source-bundle budget.");
      return {
        ...app,
        files: app.files.map((file) => file === index ? { ...file, source } : file),
        helpGuide: { stepCount: guide.length, screenshotCount: guide.length, previewOnly: true },
      };
    } catch (error) {
      if (!timedOut && error instanceof CapturePlanError) throw error;
      const failure = new Error(timedOut ? "Help screenshot capture timed out. The saved app source can be reused for recovery." :
        `Help screenshot capture failed: ${error instanceof Error ? error.message : "browser error"}`);
      if (timedOut) failure.name = "TimeoutError";
      throw failure;
    } finally {
      clearTimeout(deadline);
      options.signal?.removeEventListener("abort", abortCapture);
      await browser.close();
    }
  });
}
