---
name: Spreadsheet security reporting
description: Official SheetJS distribution and the Security Center's overly broad npm advisory ranges.
---

Use the publisher's official patched SheetJS CE distribution, not `xlsx@latest` from npm. Do not rename the package or suppress dependency scanning merely to hide findings.

**Why:** The npm registry's latest xlsx is the vulnerable 0.18.5. The publisher distributes patched 0.20.3 from its CDN. The project's OSV-backed dependency scan still flagged that release because its npm advisory ranges have no fixed version, even though the advisory descriptions specify fixes at 0.19.3 and 0.20.2.

**How to apply:** Recheck the current publisher release and advisory text during future dependency updates. Preserve XLS and XLSX support, and explicitly distinguish remaining scanner alerts from the actual installed patched version. Do not claim a clean Security Center scan when it still reports these alerts.

Publisher instructions: https://docs.sheetjs.com/docs/getting-started/installation/nodejs/
