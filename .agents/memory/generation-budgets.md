---
name: Generation budget decisions
description: Why long app output uses bounded continuation rather than silently reduced scope or incomplete drafts.
---

Recover response-budget truncation through bounded continuation using the existing model, rather than silently removing requested features or changing model tiers. Explain that larger generations may take longer and use more AI credits.

**Why:** A user reached the AI output limit after successfully authorizing Google. The failure was generation truncation, not Google setup. Maintaining the integration's per-response budget while continuing output preserves the requested functionality without allowing unlimited paid requests.

**How to apply:** Keep overall request/output limits and existing safety validation. Never make an unfinished source bundle reviewable or deployable. A successful generation check does not close the separate real-Google deployment verification requirement.
