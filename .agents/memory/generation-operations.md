---
name: Generation operation safety
description: Failure counting, timeouts and avoiding late writes when recovering stuck generation.
---
Count successful generations/preparations for the hourly safeguard, not attempts that failed before a usable result. Report active work separately from a genuine hourly limit, with retry guidance.

**Why:** Production showed repeated failed generations; counting those attempts exhausted the allowance without creating projects and hid the actual failure behind a combined busy/limit message.

Apply cancellable overall deadlines only to pre-save computation. A timed-out result must never reach persistence. Do not release a deployment lock simply because a timer fired while Google writes may still complete; bound transport requests and preserve single-use approval.

**Why:** Expiring a lock does not cancel underlying work. A retry can overlap late writes, create duplicate projects, or consume approval twice.

**How to apply:** Preserve these rules when adding queues, cancellation, retries or additional generation steps. Never promise a live-site fix until the corrected build is published.
