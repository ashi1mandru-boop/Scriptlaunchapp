import { build } from "esbuild";
import { mkdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";

await mkdir(".cache", { recursive: true });
await build({
  entryPoints: ["tests/source-budget.test.ts", "tests/google-session.test.ts", "tests/generation-recovery.test.ts", "tests/generation-jobs.test.ts", "tests/source-review.test.ts", "tests/generation-pipeline.test.ts", "tests/complex-help.test.ts", "tests/prepare-input.test.ts", "tests/generation-response.test.ts", "tests/phased-generation.test.ts", "tests/guide-recovery.test.ts", "tests/projects.test.ts", "tests/prepared-requirements.test.ts", "tests/operation-guard.test.ts", "tests/operation-routes.test.ts", "tests/sheet-storage.test.ts"],
  outdir: ".cache",
  outExtension: { ".js": ".mjs" },
  platform: "node",
  bundle: true,
  external: ["terser", "acorn", "html-minifier-terser", "googleapis", "@anthropic-ai/sdk", "playwright-core", "mongodb", "cookie-parser", "pino", "pino-http", "express", "cors", "multer", "pdf-parse", "xlsx", "mammoth"],
  format: "esm",
});
await build({
  entryPoints: ["tests/gemini-client.test.ts"],
  outdir: ".cache",
  outExtension: { ".js": ".mjs" },
  platform: "node",
  bundle: true,
  external: ["mongodb"],
  format: "esm",
});
execFileSync(process.execPath, ["--test", ".cache/gemini-client.test.mjs"], { stdio: "inherit" });
execFileSync(process.execPath, ["--test", ".cache/google-session.test.mjs"], { stdio: "inherit" });
execFileSync(process.execPath, ["--test", ".cache/source-budget.test.mjs"], { stdio: "inherit" });
execFileSync(process.execPath, ["--test", ".cache/generation-recovery.test.mjs", ".cache/generation-jobs.test.mjs", ".cache/source-review.test.mjs", ".cache/generation-pipeline.test.mjs", ".cache/complex-help.test.mjs", ".cache/prepare-input.test.mjs", ".cache/generation-response.test.mjs", ".cache/phased-generation.test.mjs", ".cache/guide-recovery.test.mjs", ".cache/projects.test.mjs", ".cache/prepared-requirements.test.mjs", ".cache/operation-guard.test.mjs", ".cache/operation-routes.test.mjs", ".cache/sheet-storage.test.mjs"], { stdio: "inherit" });
