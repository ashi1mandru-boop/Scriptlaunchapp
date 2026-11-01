---
name: Antigravity API and quota policy
description: User's chosen AI agent, quota scope, and managed-agent compatibility constraints.
---

Use Antigravity for all ScriptLaunch AI generation, preparation and repair requests, sharing the user's requested 60 RPM / 100K TPM budget across ScriptLaunch projects. Do not silently fall back to direct Flash requests with different quota pools.

**Why:** The user explicitly requested Antigravity after screenshots showed unused Antigravity allowance while direct Flash models were reaching their separate limits. This instruction concerns this product, not permission to manage unrelated projects or accounts.

**How to apply:** Preserve the Gemini key server-side. Google quotas are per Google project, not per key; local pacing cannot account for unrelated external consumers or remove Google's daily quota. The provided screenshot also showed 100 Antigravity requests/day, so do not promise 50 complete apps/day from that free allowance.

Managed Antigravity interactions require an environment and do not support `store=false`. Stateless generateContent settings cannot simply be copied to the managed agent API.

**Why:** Live API attempts rejected missing environment and disabled storage independently before a correctly configured agent request succeeded. The current official documentation is https://ai.google.dev/gemini-api/docs/antigravity-agent.

**How to apply:** Explain Google's interaction storage to users, isolate projects/phases, and never include server secrets or Google OAuth tokens in prompts. Agent total-token budgets are best-effort; use conservative shared reservations rather than claiming exact TPM measurement. Recheck official docs when changing this integration.

Reconcile completed reservations with Google's positive integer `usage.total_tokens` when available, including reasoning; retain conservative bounds when usage is absent, invalid, failed or aborted. Retain request counts, the rolling safety window and provider cooldowns.

**Why:** Reserving the full conservative input/output allowance after every completed request can unnecessarily block subsequent phases even when reported usage is much smaller. Visible output alone cannot establish agent token consumption.

**How to apply:** Never infer actual usage from source length or relax Google-imposed quotas. Reported totals may exceed the reservation and must not be capped to conceal that usage.
