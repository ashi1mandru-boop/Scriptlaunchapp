import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { describeCapabilities, type GeneratedApp } from "./generate";

// Process-local key: neither OAuth tokens nor sources are persisted. A restart
// invalidates outstanding reviews instead of accepting an unverifiable bundle.
const signingKey = randomBytes(32);
const REVIEW_DURATION_MS = 30 * 60 * 1000;
const consumed = new Map<string, number>();

export interface ReviewDraft extends GeneratedApp {
  capabilities: { service: string; description: string }[];
  expiresAt: string;
  reviewToken: string;
}

function signature(owner: string, draft: Omit<ReviewDraft, "reviewToken">) {
  return createHmac("sha256", signingKey).update(JSON.stringify({
    owner: createHash("sha256").update(owner).digest("hex"),
    title: draft.title,
    projectId: draft.projectId,
    version: draft.version,
    files: draft.files.map(({ name, type, source }) => ({ name, type, source })),
    capabilities: draft.capabilities.map(({ service, description }) => ({ service, description })),
    inputProcessing: draft.inputProcessing && {
      originalDescription: draft.inputProcessing.originalDescription,
      confirmed: draft.inputProcessing.confirmed,
      originalCharacters: draft.inputProcessing.originalCharacters,
      originalReferenceCharacters: draft.inputProcessing.originalReferenceCharacters,
      condensed: draft.inputProcessing.condensed,
      inputTokenUpperBound: draft.inputProcessing.inputTokenUpperBound,
      inputTokenBudget: draft.inputProcessing.inputTokenBudget,
      countMethod: draft.inputProcessing.countMethod,
      preparedDescription: draft.inputProcessing.preparedDescription,
    },
    helpGuide: draft.helpGuide && {
      stepCount: draft.helpGuide.stepCount,
      screenshotCount: draft.helpGuide.screenshotCount,
      previewOnly: draft.helpGuide.previewOnly,
    },
    expiresAt: draft.expiresAt,
    preparation: draft.preparation,
  })).digest("hex");
}

export function createReviewDraft(owner: string, app: GeneratedApp, now = Date.now()): ReviewDraft {
  const draft = { ...app, capabilities: describeCapabilities(app.files), expiresAt: new Date(now + REVIEW_DURATION_MS).toISOString() };
  return { ...draft, reviewToken: signature(owner, draft) };
}

export function validateReviewDraft(owner: string, draft: ReviewDraft, now = Date.now()) {
  const expires = Date.parse(draft.expiresAt);
  if (!Number.isFinite(expires) || expires <= now) {
    throw new Error("This source review expired. Generate a new app before approving deployment.");
  }
  const expected = Buffer.from(signature(owner, draft), "hex");
  const actual = Buffer.from(draft.reviewToken, "hex");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw new Error("These sources were changed, belong to another authorization, or the server restarted. Generate a new app for review.");
  }
  for (const [key, until] of consumed) if (until <= now) consumed.delete(key);
  if (consumed.has(draft.reviewToken)) throw new Error("These sources have already been submitted for deployment. Generate a new app to deploy again.");
}

export function consumeReviewDraft(draft: ReviewDraft) {
  consumed.set(draft.reviewToken, Date.parse(draft.expiresAt));
}
