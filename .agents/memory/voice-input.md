---
name: Voice input cost and review
description: Why instruction dictation uses browser speech recognition rather than a paid transcription API.
---

Keep instruction dictation separate from generation and prefer browser speech recognition over a paid transcription service.

**Why:** The user requested voice instructions immediately after raising concerns about excessive generation time and API usage. Browser dictation avoids another ScriptLaunch AI request while allowing the transcript to be reviewed before generating.

**How to apply:** Preserve typed requirements when adding speech, invalidate prior source approval on transcript edits, and never auto-submit recognized speech. Explain browser speech-service processing and browser compatibility; do not claim offline processing or guaranteed support. A paid transcription fallback would be a separate product decision.

Request microphone permission separately from starting speech recognition, then require a fresh tap to dictate on mobile.

**Why:** The user encountered browser-denied speech access on Android Chrome. Browser and operating-system permissions cannot be overridden by app code, and a media permission grant does not guarantee speech-service access.

**How to apply:** Release permission-check media tracks immediately, keep permission help and keyboard dictation available, and avoid claiming that a desktop preview verifies the user's actual phone microphone.
