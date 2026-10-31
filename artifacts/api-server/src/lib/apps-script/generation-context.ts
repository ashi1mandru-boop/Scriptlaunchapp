import { Script } from "node:vm";

// Project only reference code, never the user's requirements. The original
// sources remain unchanged in the execution checkpoint and final review.
export function sourceInterface(source: string, html = false): string {
  const unique = (values: string[]) => [...new Set(values)];
  const functions = unique([...source.matchAll(/\bfunction\s+([\w$]+)\s*\(([^)]*)\)/g)].map(match => `${match[1]}(${match[2].replace(/\s+/g, " ")})`));
  const globals = unique([...source.matchAll(/(?:^|\n)(?:const|let|var)\s+([\w$]+)\s*=/g)].map(match => match[1]));
  const fields = unique([...source.matchAll(/(?:[{,]\s*)(?:["']?)([A-Za-z_$][\w$]*)(?:["']?)\s*:/g)].map(match => match[1]));
  const markup = html ? source.replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "")
    .replace(/\sstyle\s*=\s*(?:"[^"]*"|'[^']*')/gi, "").replace(/\s+/g, " ") : undefined;
  return JSON.stringify({
    referenceProjection: true, functions, globals, objectFields: fields,
    ...(html ? { markup: markup && Buffer.byteLength(markup) > 16000
      ? [...markup.matchAll(/<(?:button|label|select|input|textarea|a)\b[^>]*>(?:[^<]*)|<[a-z][^>]*\b(?:id|name|data-[\w-]+|onclick)\s*=[^>]*>/gi)].map(match => match[0]).join("\n")
      : markup } : {
      returnShapes: unique([...source.matchAll(/\breturn\s+([^;\n]{1,300})/g)].map(match => match[1])),
    }),
  });
}

export function referenceSource(source: string, html = false) {
  return Buffer.byteLength(source, "utf8") <= 12000 ? source : sourceInterface(source, html);
}

export function compactContinuation(messages: { role: string; content: unknown }[]) {
  return messages.map(message => message.role === "assistant" && typeof message.content === "string" && Buffer.byteLength(message.content) > 20000
    ? { ...message, content: `REFERENCE INTERFACES OF THE ALREADY SAVED PREFIX (not source to repeat):\n${sourceInterface(message.content, /<html|<script|<style/i.test(message.content))}\nEXACT TAIL OF THAT PREFIX — continue after its final character:\n${Array.from(message.content).slice(-8000).join("")}` }
    : message);
}

export function sourceSyntaxError(file: { name: string; type: "SERVER_JS" | "HTML"; source: string }) {
  try {
    if (file.type === "SERVER_JS") {
      new Script(file.source);
      if (file.name === "Code" && !/\bfunction\s+doGet\s*\(/.test(file.source)) return "Code must define function doGet() as the web-app entry point.";
    } else {
      for (const script of file.source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
        const type = script[1].match(/\btype\s*=\s*["']([^"']+)["']/i)?.[1];
        if (!type || ["text/javascript", "application/javascript"].includes(type.toLowerCase())) new Script(script[2]);
      }
    }
    return undefined;
  } catch (error) {
    // Syntax-only diagnostics: do not send runtime objects, credentials or
    // provider response bodies to a repair prompt.
    return error instanceof Error ? `${error.name}: ${error.message}`.slice(0, 500) : "Invalid JavaScript syntax";
  }
}

export class GenerationContextError extends Error {
  readonly code = "generation_context";
  constructor() { super("This phase still exceeds its safe context budget after reference projection. Completed work is saved for recovery; requirements were not truncated."); }
}
