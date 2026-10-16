---
name: Runtime test bundles
description: Boundary tests must preserve normal runtime resolution for Node libraries.
---

Keep runtime Node dependencies external when bundling ESM regression tests, and test a focused router rather than importing the entire app when unrelated native-dependent document parsers are not under test.

**Why:** Bundling the full app into an ESM project-storage test caused CommonJS built-in loading errors and PDF renderer initialization errors before tests could run; these were test-bundle problems, not storage failures.

**How to apply:** Preserve workspace source bundling but normal resolution of runtime packages. Diagnose startup failures before interpreting them as failed behavior, and do not repeatedly run already-passing browser-capture suites to investigate an unrelated unit-test bundle.

Use explicitly named bundle entries when mixing production sources and tests in one build.

**Why:** Esbuild derives its output paths from the common input directory. Adding a production source entry can move newly built tests into subdirectories while an old bundle at the previous path still runs and passes.

**How to apply:** Name output entries explicitly or check the actual output paths before running focused checks. Never rely on a pre-existing cached test file.

Run browser-capture boundary tests as plain Node bundles, not through the tsx loader, including when importing an existing JavaScript bundle.

**Why:** tsx name-preservation transforms can insert references to its private `__name` helper inside functions serialized by Playwright. Those functions fail in the browser before the preview's Google bridge is installed, falsely reporting app script errors.

**How to apply:** Use the project's esbuild test runner or plain Node on a fresh bundle. Diagnose `__name is not defined` as a harness problem before changing generated application code.
