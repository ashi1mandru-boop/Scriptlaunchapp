---
name: Generated app sharing
description: Default sharing and authorization policy for generated Apps Script apps.
---

Keep newly generated apps private to their owner unless the user explicitly requests wider sharing. Use the accessing user's identity rather than giving visitors the deploying owner's permissions.

**Why:** Reference documents may contain sensitive data, and generated behavior has not been independently audited. Automatically public, owner-executed deployments could expose both data and account capabilities.

**How to apply:** Preserve these defaults when changing generation or deployment behavior; any sharing controls should make the audience and execution identity explicit.

The user wants demo visitors to open generated apps without Google sign-in, and wants Google Sheet links so users can review where project data is stored.

**Why:** The user considers Google sign-in and authorization prompts disruptive during demos.

**How to apply:** Treat anonymous app access and spreadsheet visibility as separate decisions. Explain owner-executed permissions and public-data exposure before widening either audience.
