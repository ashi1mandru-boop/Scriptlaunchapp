---
name: Generation budget decisions
description: Why long app output uses bounded continuation rather than silently reduced scope or incomplete drafts.
---

Recover response-budget truncation through bounded continuation using the existing model, rather than silently removing requested features or changing model tiers. Explain that larger generations may take longer and use more AI credits.

**Why:** A user reached the AI output limit after successfully authorizing Google. The failure was generation truncation, not Google setup. Maintaining the integration's per-response budget while continuing output preserves the requested functionality without allowing unlimited paid requests.

**How to apply:** Keep overall request/output limits and existing safety validation. Never make an unfinished source bundle reviewable or deployable. A successful generation check does not close the separate real-Google deployment verification requirement.

Automatically prepare user descriptions and reference facts into a concise, budgeted brief before coding. Keep reference data separate from user instructions and make the prepared brief inspectable before deployment. Token estimates must be labelled as approximate; enforce a UTF-8 byte limit separately, not an assumed characters-to-tokens conversion.

**Why:** The user requested automatic conversion of their input into a token-efficient form. Shorter input does not guarantee smaller generated source, and exact token counting is unavailable through the integration's supported Messages API. Silent feature removal or text slicing is not an acceptable budget strategy.

**How to apply:** Reject incomplete or over-budget preparation explicitly. Preserve bounded output continuation and source approval; distinguish input preparation budgets from the model's per-response output allowance. Explain the additional AI step and credits.
