---
name: Live Google verification
description: Prerequisites and stopping rules for real-account Apps Script deployment tests.
---

For live Google verification, confirm the browser's actual OAuth client ID and rejected origin from Google's error details, not from an assumed preview address. A configured client ID does not prove the browser origin is authorized.

**Why:** Repeated attempts remained blocked by `origin_mismatch` after the user reported saving the allowed origin. Repeating the test without inspecting the saved client configuration did not provide further evidence.

**How to apply:** After a confirmed retry still fails with the same client and origin, request a redacted screenshot of the saved Authorized JavaScript origins settings instead of repeatedly retrying. Never replace the required real-account verification with mocked OAuth, and do not mark the live deployment checks complete while sign-in is blocked.

Live deployment also requires the Apps Script API enabled in the OAuth client's Google Cloud project and in the deploying account's Apps Script user settings. Successful OAuth consent does not establish either prerequisite.

**Why:** Live deployment logs progressed from a disabled Cloud API error to “User has not enabled the Apps Script API.” Repeated configuration failures then hit the retry limiter. The user confirmed real deployment and app access worked after enabling the account-side API, so this is a verified prerequisite, not merely a suggested troubleshooting step.

**How to apply:** Check both API settings before attempting further Google writes. Diagnose repeated failures from deployment logs instead of removing the limiter or assuming reconnecting OAuth will fix the problem.
