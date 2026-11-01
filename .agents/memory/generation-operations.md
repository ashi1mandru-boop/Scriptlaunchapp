---
name: Generation operation safety
description: Failure counting, timeouts and avoiding late writes when recovering stuck generation.
---
Count successful generations/preparations for the hourly safeguard, not attempts that failed before a usable result. Report active work separately from a genuine hourly limit, with retry guidance.

**Why:** Production showed repeated failed generations; counting those attempts exhausted the allowance without creating projects and hid the actual failure behind a combined busy/limit message.

Apply cancellable overall deadlines only to pre-save computation. A timed-out result must never reach persistence. Do not release a deployment lock simply because a timer fired while Google writes may still complete; bound transport requests and preserve single-use approval.

**Why:** Expiring a lock does not cancel underlying work. A retry can overlap late writes, create duplicate projects, or consume approval twice.

**How to apply:** Preserve these rules when adding queues, cancellation, retries or additional generation steps. Never promise a live-site fix until the corrected build is published.

Generation must remain visibly tracked until a confirmed terminal outcome. A dropped web request means the outcome is unknown, not that generation failed; reconnect to account-owned work instead of automatically starting another run. Keep a persistent completion notice even when browser notifications are unavailable or denied.

**Why:** The user could not tell whether a long-brief project had completed, then received a misleading failure message when another submission collided with the still-running work. They explicitly requested progress and completion notifications.

**How to apply:** Recover status and the reviewable result after reconnecting; distinguish connection loss from a real failure. Keep source approval and Google deployment separate from generation completion. Offer internal project refresh that preserves the brief and current Google connection. This request does not call for persisting Google access tokens in browser storage.

The preview area must show the ongoing build, not stay at “Your app appears here” until the entire generation finishes. Show actual available interface source progressively; never present an incomplete snapshot as a completed or deployable project.

**Why:** The user explicitly requested an interactive live generation view in that section, alongside fixing provider errors and reducing generation time.

**How to apply:** Keep work-in-progress previews honest about missing files, sandbox-only interactions, resets as files arrive, and unavailable Google-backed actions. Final validation and explicit source approval remain separate requirements.

Timeout recovery must keep completed work and automatically continue unfinished phases in smaller sections. A user must not have to recreate a nearly completed project or provide its references and API keys again just because an operation timed out.

**Why:** The user repeated this requirement after a published build hit the overall 15-minute deadline with five of six files finished. File-by-file generation alone did not solve whole-operation timeouts; a preview is not an execution checkpoint.

**How to apply:** Persist owner-scoped raw source, the original prepared requirements and plan before advancing. Resume only unfinished work, including help-only failures, with bounded recovery windows and fenced worker ownership. Never cache Google access tokens in checkpoints or allow late abandoned attempts to save. If provider quotas prevent completion, preserve the checkpoint and offer resume rather than silently restarting or retrying indefinitely. Older previews may need their assembled page shell rebuilt because they lack original include markers.

The user repeatedly requests that generation errors be returned to the LLM for correction and that generation continue until the project completes, preserving previous work rather than requiring repeated manual regeneration.

**Why:** They reiterated this after a small app finished its source files but failed to save, and raised the cost of repeated troubleshooting and generation.

**How to apply:** Return actionable generated-code and guide diagnostics to the chosen LLM automatically. Repair deterministic orchestration/storage bugs in application code, not with additional LLM calls. Preserve bounded spending, authentication/quota stops and genuine concurrency protection; never promise that every external failure can be solved by an unlimited loop.

MongoDB driver serialization and standalone BSON defaults differ: the driver's default can turn explicit undefined fields into null. Treat missing optional new-project version metadata as nullish, and test the persistence boundary with driver BSON options rather than structuredClone alone.

**Why:** New builds were misclassified as updates after checkpoint persistence and failed with a false version conflict despite completed source. Standalone BSON serialization initially hid the problem because it omitted undefined fields.

**How to apply:** Normalize optional metadata at persistence boundaries without weakening checks on genuine updates. Regression tests must include serialization before resuming work; in-memory mocks alone do not reproduce production storage semantics.
