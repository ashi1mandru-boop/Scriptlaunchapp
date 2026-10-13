---
name: Generated-app help
description: User expectations and privacy decisions for generated-app walkthroughs.
---

The user wants help inside every generated app, with app-specific numbered instructions, an image for each step, Next/Back navigation, and authentication instructions. Open the guide in a popup instead of expanding it inline. Use a small floating Help button that takes no space in the app layout, not an inline banner with a title and description. Place it at the top-right, not the bottom. It is not merely a tutorial for ScriptLaunch itself.

**Why:** The user explicitly selected “Users of every generated app,” then requested a popup. They subsequently showed the remaining banner taking up a column alongside a generated form and asked why it still consumed extra space. They also reported the floating button being at the bottom as a problem; the correction places it at the top-right.

**How to apply:** Preserve this distinction when changing onboarding. Use actual screenshots of the generated interface, not stock illustrations or fabricated feature results.

Capture screenshots before any Google deployment in an isolated preview without network access or account credentials. Temporary example inputs may demonstrate browser-local controls. Do not fabricate successful Google-backed results or misrepresent an authorization checklist as Google's real sign-in screen.

**Why:** Generated code is not trusted, reference files may contain private data, and generation must not create Google resources before approval. Inline images in the reviewed private source bundle avoid creating separately public screenshot assets.

**How to apply:** Keep screenshot production isolated and bounded. Include screenshots in the approved bundle so deployment uploads exactly what the owner reviewed.

Recover mismatched screenshot selectors by repairing only the help plan, using the exact validated interface source. Retry capture once; never skip the required guide, fabricate screenshots, change app requirements, or weaken isolation to get past a failure.

**Why:** A user-generated help step referenced a missing or hidden vendor control and blocked otherwise completed generation. AI-generated selectors can disagree with the actual app or omit tab navigation.

**How to apply:** Wait briefly for asynchronous visibility; require unique controls. Treat guide mismatches separately from browser script errors, unsafe credential inputs, missing Chromium, timeouts and size limits. Non-plan failures remain explicit.

Run live screenshot smoke checks through a production-style bundle rather than direct TSX evaluation.

**Why:** Direct TSX live checks reported browser script errors in the capture harness, while the same fixture and real-provider repair passed when bundled like the API server. Browser-evaluated callbacks must be tested in the deployed compilation environment.

**How to apply:** Prefer the bundled API test runner and explicitly bundled live smoke checks when diagnosing capture regressions; do not infer a generated-app defect solely from a direct TSX run.

Treat blocked form navigation as a fail-closed capture outcome, not a reason to relax screenshot isolation.

**Why:** Chromium enforces `form-action 'none'`, but a generated form submission can leave Playwright waiting for navigation even though no request reaches the destination.

**How to apply:** Keep a bounded capture deadline and assert that attempted submission produces no network writes or completed guide. Test ordinary blocked fetch/resource requests separately from navigation attempts.
