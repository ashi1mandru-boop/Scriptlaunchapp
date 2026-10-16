import type { GeneratedApp } from "./generate";
import { stripSheetLink } from "./sheet-storage";
import { MOVE_TO_PROJECT_TOOLBAR } from "./project-toolbar";

const MANAGE_START = "<!-- scriptlaunch:manage:start -->";
const MANAGE_END = "<!-- scriptlaunch:manage:end -->";

export function attachManageProject(app: GeneratedApp, projectId: string): GeneratedApp {
  const publicUrl = process.env.SCRIPTLAUNCH_PUBLIC_URL;
  if (!publicUrl) throw new Error("Configure SCRIPTLAUNCH_PUBLIC_URL before generating saved projects.");
  const url = new URL(publicUrl);
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("SCRIPTLAUNCH_PUBLIC_URL must be a public HTTPS launcher URL.");
  url.searchParams.set("project", projectId);
  url.hash = "";
  const href = url.toString().replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
  const link = `${MANAGE_START}<nav aria-label="Project management" style="position:static!important;flex:0 0 auto;padding:8px;font:13px system-ui"><a href="${href}" target="_blank" rel="noopener noreferrer">Manage Project</a></nav><script>(${MOVE_TO_PROJECT_TOOLBAR})(document.currentScript.previousElementSibling);</script>${MANAGE_END}`;
  return {
    ...app, files: app.files.map((file) => {
      if (file.name !== "Index" || file.type !== "HTML") return file;
      const source = stripOrchestratorHelp(file.source);
      const result = /<body\b[^>]*>/i.test(source) ? source.replace(/<body\b[^>]*>/i, (body) => `${body}\n${link}`) : `${link}\n${source}`;
      return { ...file, source: result };
    }),
  };
}

// Screenshots and previous launcher-owned helpers are rebuilt for every update.
// Do not send hundreds of KB of embedded JPEGs back through the model.
export function stripOrchestratorHelp(source: string) {
  return stripSheetLink(source).replace(/<!-- scriptlaunch:manage:start -->[\s\S]*?<!-- scriptlaunch:manage:end -->/g, "")
    .replace(/<sl-help-guide\b[^>]*><\/sl-help-guide>\s*<script\b[^>]*id=["']sl-help-data["'][^>]*>[\s\S]*?<\/script>\s*<script>[\s\S]*?<\/script>/gi, "");
}

export function projectSourceContext(app: GeneratedApp) {
  return app.files.filter((file) => file.type !== "JSON" && file.name !== "ScriptLaunchData").map((file) =>
    `FILE ${file.name} (${file.type})\n${stripOrchestratorHelp(file.source).replace(/data:image\/[a-z+.-]+;base64,[A-Za-z0-9+/=]+/gi, "[embedded image omitted from AI input]")}`,
  ).join("\n\n");
}
