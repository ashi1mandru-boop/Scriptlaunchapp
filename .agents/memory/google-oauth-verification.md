---
name: Google OAuth verification
description: Separate preview-origin failures from published-site OAuth readiness and real deployment verification.
---

Verify Google Identity Services on the actual published origin separately from the preview. Do not treat a preview `origin_mismatch` as proof that production authorization is broken.

**Why:** During completion testing, the preview origin returned `origin_mismatch`, while the published origin opened Google's real sign-in screen correctly.

**How to apply:** Obtain the current published URL from deployment metadata and use a fresh browser context without OAuth stubs. Opening Google sign-in does not prove account consent or a real Apps Script deployment succeeded; mocked review-flow tests cannot close the real-account verification requirement.

Keep a valid Google connection across page refreshes, without storing Google tokens in browser storage or retaining source approval.

**Why:** The user explicitly reported having to choose a Google account on every refresh and requested persistent login. The existing browser token grant has a finite provider lifetime, not an offline refresh grant; a remembered connection must not be described as indefinite access.

**How to apply:** Use encrypted server-side session storage and an opaque HttpOnly cookie. Restore the connection after refresh and rehydrate owner-scoped work, but require fresh source approval. Expiry or revoked consent can still require reconnection. Test real Google consent separately from mocked cookie/refresh regressions.
