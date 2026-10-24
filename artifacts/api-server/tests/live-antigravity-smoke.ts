// Manual live verification only. Uses the configured key; never saves a project
// or deploys to Google. Do not add this paid/provider-dependent run to unit tests.
import { generateApp } from "../src/lib/apps-script/generate";
import { projectDatabase } from "../src/lib/projects";
const start = Date.now();
try {
  const app = await generateApp(
    "Build a Book Review Manager public demo. Store book title, author, review status (Pending, Reading, Completed), and notes. Allow adding, editing and deleting records, filtering by status and searching title/author. Show an empty state and safe server failure messages. Keep it compact: Code, Index and at most one Styles/Client fragment. Use the dedicated ScriptLaunchData API only. Include stable visible sections for screenshot help. No email, Drive documents, Google login, automation triggers or other account integrations.",
    "", undefined, undefined, undefined, AbortSignal.timeout(14 * 60000),
    async (stage, message, preview) => {
      process.stdout.write(JSON.stringify({ stage, message, completedFiles: preview?.completedFiles, elapsedSeconds: Math.round((Date.now() - start) / 1000) }) + "\n");
    },
  );
  process.stdout.write(JSON.stringify({
    verified: true, elapsedSeconds: Math.round((Date.now() - start) / 1000),
    files: app.files.map(file => ({ name: file.name, type: file.type, characters: file.source.length })),
    help: app.helpGuide, persisted: false, deployed: false,
  }) + "\n");
} catch (error) {
  process.stderr.write(JSON.stringify({ verified: false, message: error instanceof Error ? error.message : "Live generation failed", elapsedSeconds: Math.round((Date.now() - start) / 1000) }) + "\n");
  process.exitCode = 1;
} finally {
  if (process.env.MONGODB_URI) {
    const { client } = await projectDatabase();
    await client.close();
  }
}
