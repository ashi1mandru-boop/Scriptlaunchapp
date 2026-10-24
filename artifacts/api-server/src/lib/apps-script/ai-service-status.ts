const BACKOFF_MS = 60_000;
let authorizationBlockedUntil = 0;

export const AI_AUTHORIZATION_MESSAGE =
  "Google rejected this app's Antigravity authorization. Your description and files are unchanged; nothing was generated or deployed. The project owner must check the Gemini API key, API restrictions, and Antigravity access for the Google project. Reconnecting Google or shortening the description will not fix this.";

export function aiAuthorizationBackoff(now = Date.now()) {
  return Math.max(0, Math.ceil((authorizationBlockedUntil - now) / 1000));
}

// Called only after excluding project/storage errors. Do not return provider
// response bodies: they may contain internal identifiers or sensitive details.
export function recordAiAuthorizationFailure(error: unknown, now = Date.now()) {
  let current = error;
  for (let depth = 0; depth < 3 && current && typeof current === "object"; depth++) {
    const candidate = current as { status?: unknown; cause?: unknown };
    if (candidate.status === 401 || candidate.status === 403) {
      authorizationBlockedUntil = now + BACKOFF_MS;
      return true;
    }
    current = candidate.cause;
  }
  return false;
}
