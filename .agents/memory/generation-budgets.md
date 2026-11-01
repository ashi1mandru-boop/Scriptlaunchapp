---
name: Generation budget decisions
description: Why long app output uses bounded continuation rather than silently reduced scope or incomplete drafts.
---

Generate large apps through a shared plan and independent file phases, with bounded continuation inside each file, rather than extending one whole-app JSON response indefinitely. Preserve requested features and the user's chosen provider; explain that larger generations take longer and use more AI credits. The user now requests Antigravity through their Gemini key; see [Antigravity policy](antigravity-policy.md).

**Why:** The user exhausted whole-app output continuation even on a modest description. Short input does not imply short generated code. Per-file output preserves the model's response allowance without unlimited paid requests.

**How to apply:** Keep overall request/output limits and existing safety validation. Never make an unfinished source bundle reviewable or deployable. A successful generation check does not close the separate real-Google deployment verification requirement.

Use raw source for file phases and structured JSON only for planning and help. Pass actual completed server/DOM interfaces to client phases, and write help against the assembled source rather than planned selectors.

**Why:** Live trials sometimes returned fenced HTML instead of a JSON-wrapped file, and independently generated clients misread a real server's array response because the abstract plan described a different envelope. Early help targets also referred to controls hidden in empty/error states.

**How to apply:** Avoid conflicting whole-app and single-file response schemas. Keep actual response envelopes and DOM IDs authoritative; retain final syntax, screenshot, safety and review checks instead of claiming generated apps are guaranteed error-free.

Verify AI authorization in the published runtime separately from successful development generation. Secret existence alone does not establish approval.

**Why:** A live development generation passed, but the published app subsequently received provider 401 `ApiKey not approved` despite both managed AI settings being present. The application's generic 502 wrapper obscured that distinct authentication failure.

**How to apply:** Inspect production provider status before changing token budgets or Google authorization. Do not claim that a development smoke test proves published AI access, and do not rotate or expose credentials to diagnose approval. The managed Anthropic incident is historical; it is not a reason to require Anthropic configuration after switching to Gemini.

Automatically prepare user descriptions and reference facts into a concise, budgeted brief before coding. Keep reference data separate from user instructions and make the prepared brief inspectable before deployment. Token estimates must be labelled as approximate; enforce a UTF-8 byte limit separately, not an assumed characters-to-tokens conversion.

**Why:** The user requested automatic conversion of their input into a token-efficient form. Shorter input does not guarantee smaller generated source, and exact token counting is unavailable through the integration's supported Messages API. Silent feature removal or text slicing is not an acceptable budget strategy.

**How to apply:** Reject incomplete or over-budget preparation explicitly. Preserve bounded output continuation and source approval; distinguish input preparation budgets from the model's per-response output allowance. Explain the additional AI step and credits.

Model discovery and a short connection check do not prove that a full multi-request Gemini generation will finish. Handle transient capacity failures and per-model quotas throughout preparation, file generation and help, with one bounded retry policy rather than nested retries.

**Why:** Gemini listed models that returned 404 or persistent 503; another model passed a short check and wrote all source files but hit 429 during the help request. A later full run encountered 503 on both available models. Do not report a complete live generation as verified on the basis of a smoke response.

**How to apply:** Preserve user requirements during bounded retries, stop promptly on authorization failures, and report quota/capacity failures honestly when recovery is exhausted. The later Antigravity-only request supersedes the historical direct-model failover policy. Keep partial previews distinct from deployable results. Never claim that retries can remove Google-imposed quotas or capacity limits.

Budget reference context separately from requirements and generated output. Large completed sources can be represented by their actual interfaces, and long continuation prefixes by reference interfaces plus an exact tail; keep the full original source in the checkpoint.

**Why:** A later live build failed its input-context budget after finishing Code and Index despite already using per-file generation. Repeating complete interfaces and accumulated output made subsequent calls larger than the phase budget. The user repeated the requirement to repair errors with Gemini and resume only unfinished work.

**How to apply:** Never silently truncate requirements to make reference code fit. Feed bounded validation diagnostics and the failed source/response back to the chosen agent for repair; keep unrelated completed files unchanged and all safety checks active. Transient errors and repairable validation errors differ from authorization, unsupported integrations and daily quotas, which cannot honestly be promised to self-repair.

Handle future source-budget generation errors by returning the error to the LLM, splitting into smaller modules and simplifying code while keeping previous work and changes intact. Do not apply this instruction to existing setups.

**Why:** The user repeated this requirement after all generated files finished but their assembled source exceeded the safe source budget. They explicitly limited these instructions to future generation quota errors, not existing setups.

**How to apply:** Keep original completed source checkpoints separate from optimization candidates, preserve requested features and interfaces, and validate the final expanded bundle, not just individual fragments. Splitting alone cannot fix an aggregate-size limit. Do not bulk-rewrite saved versions, auto-repair deployed apps, or restart historical failures under this policy.

Prefer the fewest coherent generation files for small forms and single-page CRUD apps; do not apply large-app modular scaffolding indiscriminately. Keep existing checkpoint plans intact.

**Why:** The user reported not finishing even one small form because generation took too long, timed out and consumed too much API usage. Each additional phase repeats instructions, incurs agent work and may wait on shared quotas.

**How to apply:** Encourage compact complete implementations without unsolicited features or decorative source. Keep larger apps modular, preserve all requested behaviors, and retain full source output capacity rather than forcing extra continuation requests. Mocked call-count tests are not proof of live generation speed.
