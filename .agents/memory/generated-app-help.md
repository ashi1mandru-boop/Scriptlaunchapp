---
name: Generated-app help
description: User expectations and privacy decisions for generated-app walkthroughs.
---

The user wants a separate help banner inside every generated app, with app-specific numbered instructions, an image for each step, Next/Back navigation, and authentication instructions. It is not merely a tutorial for ScriptLaunch itself.

**Why:** The user explicitly selected “Users of every generated app” when asked where the guide should appear.

**How to apply:** Preserve this distinction when changing onboarding. Use actual screenshots of the generated interface, not stock illustrations or fabricated feature results.

Capture screenshots before any Google deployment in an isolated preview without network access or account credentials. Temporary example inputs may demonstrate browser-local controls. Do not fabricate successful Google-backed results or misrepresent an authorization checklist as Google's real sign-in screen.

**Why:** Generated code is not trusted, reference files may contain private data, and generation must not create Google resources before approval. Inline images in the reviewed private source bundle avoid creating separately public screenshot assets.

**How to apply:** Keep screenshot production isolated and bounded. Include screenshots in the approved bundle so deployment uploads exactly what the owner reviewed.
