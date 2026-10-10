// Optional billed check. Bundle like the production server before running:
// esbuild tests/live-guide-repair-smoke.ts --bundle --platform=node --format=esm
//   --external:@anthropic-ai/sdk --external:playwright-core --outfile=.cache/live-guide-repair.mjs
import assert from "node:assert/strict";
import { createAiClient, GENERATION_MODEL } from "../src/lib/apps-script/ai-client";
import { attachHelpWithRecovery, GUIDE_REPAIR_SYSTEM } from "../src/lib/apps-script/guide-recovery";
import type { GeneratedApp } from "../src/lib/apps-script/generate";

const app: GeneratedApp = {
  title: "Vendor manager",
  files: [
    { name: "Code", type: "SERVER_JS", source: 'function doGet(){return HtmlService.createHtmlOutputFromFile("Index");}' },
    { name: "Index", type: "HTML", source: `<!doctype html><html><body>
      <button id="vendors-tab">Vendors</button>
      <section id="vendors" hidden><h2>Vendors</h2><label>Vendor name<input id="vendor-name"></label>
      <button id="save-vendor">Add vendor</button><p>Vendor records use Google Sheets when deployed. No live data is loaded in preview.</p></section>
      <section id="orders"><h2>Orders</h2><p>No orders loaded in preview.</p></section>
      <script>document.getElementById("vendors-tab").onclick=()=>{document.getElementById("vendors").hidden=false;};</script>
      </body></html>` },
  ],
};
const client = createAiClient();
let repairs = 0;
const result = await attachHelpWithRecovery(app, [
  { title: "Add vendor", instruction: "Open Vendors and enter a name, then select Add vendor.", targetSelector: "#vendors", previewActions: [{ kind: "click", selector: "#add-vendor" }] },
  { title: "Review orders", instruction: "Review orders in the Orders section.", targetSelector: "#orders" },
], [{ service: "Google Sheets", description: "Live data not available in isolated previews." }], async (input) => {
  repairs++;
  return client.messages.create({
    model: GENERATION_MODEL, max_tokens: 8192, system: GUIDE_REPAIR_SYSTEM,
    messages: [{ role: "user", content: input }],
  });
});
assert.equal(repairs, 1);
assert.ok(result.helpGuide && result.helpGuide.screenshotCount >= 3);
assert.ok(result.files[1].source.includes('id="save-vendor"'));
assert.deepEqual(result.files[0], app.files[0]);
console.log(JSON.stringify({ repairs, helpGuide: result.helpGuide, sourceRetained: true, googleWrites: 0 }));
