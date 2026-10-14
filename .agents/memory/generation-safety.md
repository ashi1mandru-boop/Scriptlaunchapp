---
name: Generated app sharing
description: Default sharing and authorization policy for generated Apps Script apps.
---

New projects default to public demos, running as the deploying owner. New data sheets use General access “Anyone with the link” with “Editor”; the creating account remains Owner. Existing sheets and private deployments must not be silently widened.

**Why:** The user initially chose public demos and view-by-link Sheets, then explicitly requested “Anyone with the link” with “Editor” for generated sheets, keeping themselves under People with access as Owner. Existing project data may be sensitive and this default applies to new sheets.

**How to apply:** Explain public data and owner execution at review, keep visitors away from unrelated account services, use project-specific Sheets, and retain explicit source approval. Never claim the deploying owner can skip Google's initial authorization or organizational sharing restrictions.

The user wants demo visitors to open generated apps without Google sign-in, and wants Google Sheet links so users can review where project data is stored.

**Why:** The user considers Google sign-in and authorization prompts disruptive during demos.

**How to apply:** Treat anonymous app access and spreadsheet visibility as separate decisions. Explain owner-executed permissions and public-data exposure before widening either audience.
