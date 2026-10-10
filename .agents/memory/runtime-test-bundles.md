---
name: Runtime test bundles
description: Boundary tests must preserve normal runtime resolution for Node libraries.
---

Keep runtime Node dependencies external when bundling ESM regression tests, and test a focused router rather than importing the entire app when unrelated native-dependent document parsers are not under test.

**Why:** Bundling the full app into an ESM project-storage test caused CommonJS built-in loading errors and PDF renderer initialization errors before tests could run; these were test-bundle problems, not storage failures.

**How to apply:** Preserve workspace source bundling but normal resolution of runtime packages. Diagnose startup failures before interpreting them as failed behavior, and do not repeatedly run already-passing browser-capture suites to investigate an unrelated unit-test bundle.
