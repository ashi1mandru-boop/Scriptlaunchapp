---
name: Voice input cost and review
description: Why instruction dictation uses browser speech recognition rather than a paid transcription API.
---

Keep instruction dictation separate from generation and prefer browser speech recognition over a paid transcription service.

**Why:** The user requested voice instructions immediately after raising concerns about excessive generation time and API usage. Browser dictation avoids another ScriptLaunch AI request while allowing the transcript to be reviewed before generating.

**How to apply:** Preserve typed requirements when adding speech, invalidate prior source approval on transcript edits, and never auto-submit recognized speech. Explain browser speech-service processing and browser compatibility; do not claim offline processing or guaranteed support. A paid transcription fallback would be a separate product decision.
