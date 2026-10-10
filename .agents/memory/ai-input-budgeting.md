---
name: AI input budgeting
description: Token-counting limitation and requirement-preservation policy for long briefs.
---

Long descriptions should be condensed as requirements, not silently chopped at a character limit. Preserve roles, exact values, permissions, workflows, and create/edit/delete behaviors; make the prepared requirements available for review.

**Why:** The user requested that large normal-text inputs be understood and converted to fit the model's token limit before proceeding.

**How to apply:** Use complete, Unicode-safe chunks and bounded hierarchical condensation. Fail explicitly if condensation cannot fit safely, and do not claim semantic preservation is a guaranteed security or completeness audit.

The Replit Anthropic proxy rejected the SDK count_tokens endpoint with INVALID_ENDPOINT during live testing. Do not assume exact token counting is available simply because the SDK exposes it.

**Why:** Counting is a provider-proxy capability, separate from normal message generation.

**How to apply:** Use and label a conservative UTF-8 token upper bound when exact counting is unavailable, reserving room for system text and message overhead. Recheck endpoint support before changing this policy.
