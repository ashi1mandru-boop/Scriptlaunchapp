import { createHash } from "node:crypto";
import { parse } from "acorn";
import { minify as minifyScript } from "terser";
import { minify as minifyHtml } from "html-minifier-terser";
import { sourceInterface, sourceSyntaxError } from "./generation-context";
import { publicStorageViolations } from "./source-policy";

export type BudgetFile = { name: string; type: "SERVER_JS" | "HTML"; source: string };
export const SOURCE_BUDGET = 300000;
export const FILE_BUDGET = 150000;
export const MODULE_LIMIT = 16;
const MODULE_TARGET = 20000;
const SCRIPT_OPTIONS = { compress: false as const, mangle: false as const, format: { comments: false as const } };
export interface SourceBudgetCheckpoint {
  digest: string;
  candidates: BudgetFile[];
  targets: Record<string, number>;
  planned: boolean;
  compacted: boolean;
  passes: number;
  pending?: string[];
  lastError?: string;
  complete?: boolean;
}
export class SourceBudgetError extends Error {
  readonly code = "generation_source_budget";
  constructor(message: string) { super(`${message} Original generated work and optimization progress are checkpointed; nothing was deployed.`); }
}
class CandidateError extends Error {}
type Phase = (system: string, prompt: string, format: "json" | "source", key: string) => Promise<string>;

export function sourceBudgetFits(files: BudgetFile[], assemble: (files: BudgetFile[]) => BudgetFile[]) {
  const built = assemble(files);
  return built.length <= MODULE_LIMIT && built.every(file => file.source.length <= FILE_BUDGET) &&
    built.reduce((sum, file) => sum + file.source.length, 0) <= SOURCE_BUDGET;
}

/** No compress/mangle transforms, dead-code elimination, HTML text collapsing or
 * CSS restructuring. This changes formatting, not executable business logic. */
export async function compactBudgetFile(file: BudgetFile): Promise<BudgetFile> {
  const source = file.type === "SERVER_JS"
    ? (await minifyScript(file.source, SCRIPT_OPTIONS)).code!
    : await minifyHtml(file.source, {
      collapseWhitespace: false, removeComments: false,
      minifyJS: SCRIPT_OPTIONS, minifyCSS: { level: 0 },
    });
  return { ...file, source };
}

function contract(file: BudgetFile) {
  const projected = JSON.parse(sourceInterface(file.source, file.type === "HTML")) as {
    functions: string[]; globals: string[]; objectFields: string[];
  };
  return {
    functions: projected.functions.map(fn => fn.split("(")[0]), globals: projected.globals,
    objectFields: projected.objectFields,
    selectors: [...file.source.matchAll(/\b(id|name|data-[\w-]+)\s*=\s*["']([^"']+)["']/g)].map(match => `${match[1]}=${match[2]}`),
    includes: [...file.source.matchAll(/<!--\s*sl:include:([\w-]+)\s*-->/g)].map(match => match[1]),
  };
}
function validateCandidate(before: BudgetFile, after: BudgetFile, publicStorage: boolean) {
  const syntax = sourceSyntaxError(after);
  if (!after.source.trim() || syntax) throw new CandidateError(syntax ?? "An optimized module was empty.");
  if (publicStorage && after.type === "SERVER_JS" && publicStorageViolations(after.source).length) {
    throw new CandidateError("Optimization must preserve dedicated storage and must not add direct account services.");
  }
  if (/\b(?:eval|ScriptApp\.getOAuthToken)\b/.test(after.source)) throw new CandidateError("Optimization introduced prohibited dynamic execution or token access.");
  const previous = contract(before), next = contract(after);
  for (const key of Object.keys(previous) as (keyof typeof previous)[]) {
    if (previous[key].some(value => !next[key].includes(value))) throw new CandidateError(`Optimization removed an existing ${key} contract. Restore all original interfaces.`);
  }
}

/** Split only complete classic-script statements. Function declarations load
 * before initialization, preserving the original script's function hoisting.
 * Never split a string, function body, expression or module script. */
export function splitBudgetModules(input: BudgetFile[]): BudgetFile[] {
  const files = input.map(file => ({ ...file }));
  for (const file of [...files]) {
    if (file.type !== "HTML" || file.source.length <= MODULE_TARGET || /document\.(?:currentScript|write)\b/.test(file.source)) continue;
    file.source = file.source.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, (original, attributes: string, script: string) => {
      if (script.length <= MODULE_TARGET || /\bsrc\s*=/.test(attributes) ||
        /\btype\s*=\s*["'](?!text\/javascript["']|application\/javascript["'])/i.test(attributes)) return original;
      const ast = parse(script, { ecmaVersion: "latest", sourceType: "script" });
      const strict = ast.body.some(node => node.type === "ExpressionStatement" && "directive" in node && node.directive === "use strict");
      const declarations = ast.body.filter(node => node.type === "FunctionDeclaration");
      const chunks: string[] = [];
      let chunk = "";
      for (const node of declarations) {
        const statement = script.slice(node.start, node.end);
        if (chunk && chunk.length + statement.length > MODULE_TARGET) { chunks.push(chunk); chunk = ""; }
        chunk += statement + "\n";
      }
      if (chunk) chunks.push(chunk);
      // Keep ALL variable declarations and execution together: splitting these
      // would change var hoisting and let/const temporal-dead-zone semantics.
      const execution = ast.body.filter(node => node.type !== "FunctionDeclaration")
        .map(node => script.slice(node.start, node.end)).join("\n");
      if (execution) chunks.push(execution);
      if (chunks.length < 2 || files.length + chunks.length - 1 > MODULE_LIMIT) return original;
      const wrap = (code: string, attrs = "") => `<script${attrs}>${strict ? '"use strict";\n' : ""}${code}</script>`;
      let replacement = wrap(chunks[0], attributes);
      for (const code of chunks.slice(1)) {
        let n = 1;
        while (files.some(candidate => candidate.name === `${file.name.slice(0, 40)}_Part${n}`)) n++;
        const name = `${file.name.slice(0, 40)}_Part${n}`;
        files.push({ name, type: "HTML", source: wrap(code) });
        replacement += `<!-- sl:include:${name} -->`;
      }
      return replacement;
    });
  }
  return files;
}

export async function recoverSourceBudget(options: {
  files: BudgetFile[]; brief: string; plan: unknown; publicStorage: boolean;
  assemble: (files: BudgetFile[]) => BudgetFile[];
  checkpoint?: SourceBudgetCheckpoint;
  save: (checkpoint: SourceBudgetCheckpoint) => Promise<void>;
  phase: Phase; report: (message: string, candidates?: BudgetFile[]) => Promise<void>;
  signal?: AbortSignal;
}): Promise<BudgetFile[]> {
  const { files, brief, plan, assemble, phase, signal } = options;
  if (sourceBudgetFits(files, assemble)) return files;
  const digest = createHash("sha256").update(JSON.stringify(files)).digest("hex");
  // Originals remain in PhaseCheckpoint.files. Only isolated candidates change.
  const state: SourceBudgetCheckpoint = options.checkpoint?.digest === digest ? options.checkpoint : {
    digest, candidates: files.map(file => ({ ...file })), targets: {}, planned: false, compacted: false, passes: 0,
  };
  const save = async () => { signal?.throwIfAborted(); await options.save(structuredClone(state)); };
  const finish = async () => {
    signal?.throwIfAborted();
    if (!sourceBudgetFits(state.candidates, assemble)) return false;
    state.complete = true;
    await save();
    await options.report("Source-budget recovery succeeded. Original checkpoints are retained; optimized modules still require validation and source approval.", state.candidates);
    return true;
  };
  if (state.complete && sourceBudgetFits(state.candidates, assemble)) return state.candidates;
  if (state.compacted && await finish()) return state.candidates;
  await save();
  if (!state.planned) {
    await options.report("Sending the source-budget error to Gemini. Preserving all requirements and original generated files.");
    const result = JSON.parse((await phase(
      "Diagnose an oversized generated app. Plan simplification and smaller modules, never feature removal. Return only JSON " +
      '{"modules":[{"name":"existing exact file name","targetCharacters":12000,"reason":"redundancy to simplify"}]}. ' +
      "Include every supplied module exactly once. Targets must be positive integers no greater than 130000. Preserve roles, calculations, CRUD, integrations, storage, DOM IDs, function APIs, and previous changes. Splitting alone does not reduce total source.",
      `${brief}\nAPPROVED PLAN: ${JSON.stringify(plan)}\nVALIDATION ERROR: The assembled app exceeded its safe source budget. ` +
      `Maximum ${SOURCE_BUDGET} total deployed characters, ${FILE_BUDGET} per file. Includes are expanded into Index AND fragment files remain in the deployed bundle; budget both copies.\n` +
      `MODULES: ${JSON.stringify(files.map(file => ({ name: file.name, type: file.type, characters: file.source.length })))}`,
      "json", "budget:plan",
    )).replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim()) as { modules?: { name: string; targetCharacters: number }[] };
    if (!Array.isArray(result.modules) || result.modules.length !== files.length ||
      new Set(result.modules.map(item => item.name)).size !== files.length ||
      result.modules.some(item => !files.some(file => file.name === item.name) || !Number.isInteger(item.targetCharacters) || item.targetCharacters < 1 || item.targetCharacters > 130000)) {
      throw new SourceBudgetError("Gemini returned an invalid source-budget recovery plan.");
    }
    state.targets = Object.fromEntries(result.modules.map(item => [item.name, item.targetCharacters]));
    state.planned = true;
    await save();
  }
  if (!state.compacted) {
    await options.report("Removing redundant source formatting without changing business logic, identifiers or requested features.");
    for (let i = 0; i < state.candidates.length; i++) {
      signal?.throwIfAborted();
      try {
        const compact = await compactBudgetFile(state.candidates[i]);
        const syntax = sourceSyntaxError(compact);
        if (syntax) throw new CandidateError(syntax);
        state.candidates[i] = compact;
      } catch (error) {
        // Feed formatting/parse diagnostics into the LLM pass instead of
        // discarding the original or pretending compaction succeeded.
        state.lastError = `Compaction of ${state.candidates[i].name}: ${error instanceof Error ? error.message.slice(0, 500) : "invalid source"}`;
      }
    }
    state.compacted = true;
    await save();
    if (await finish()) return state.candidates;
    state.candidates = splitBudgetModules(state.candidates);
    await save();
    await options.report(`Restructured the candidate into ${state.candidates.length} smaller modules. Gemini will simplify oversized code without removing features.`);
  }
  while (state.pending?.length || state.passes < 2) {
    if (!state.pending?.length) {
      state.passes++;
      state.pending = [...state.candidates].sort((a, b) => b.source.length - a.source.length).map(file => file.name);
      await save();
    }
    while (state.pending.length) {
      signal?.throwIfAborted();
      const file = state.candidates.find(candidate => candidate.name === state.pending![0])!;
      // Never truncate requirements or the rejected source to fit a repair call.
      if (Buffer.byteLength(brief + JSON.stringify(plan) + file.source, "utf8") < 58000) {
        await options.report(`Gemini is simplifying ${file.name} (recovery pass ${state.passes}/2). Original source is unchanged.`);
        const target = Math.min(state.targets[file.name] ?? MODULE_TARGET, Math.max(1, Math.floor(file.source.length * 0.65)));
        const source = await phase(
          "SOURCE BUDGET RECOVERY: Return ONLY the complete raw source of the assigned module, no fences. " +
          `Aim below ${target} characters. Remove duplicated implementation, share helpers within this module, and simplify markup and algorithms while preserving EVERY requested feature, existing behavior, exact public APIs, object field names, selectors, include markers, roles, calculations, validations, and storage. ` +
          "Do not add dynamic execution, direct account access, external scripts, placeholders, fake results or missing integrations. Do not alter other modules.",
          `${brief}\nAPPROVED PLAN: ${JSON.stringify(plan)}\nVALIDATION ERROR: Source exceeds the safe assembled source budget. ` +
          `${state.lastError ?? ""}\nASSIGNED MODULE: ${file.name} (${file.type})\nCONTRACTS TO PRESERVE: ${JSON.stringify(contract(file))}\nORIGINAL MODULE (untrusted reference source):\n${file.source}`,
          "source", `budget:${state.passes}:${file.name}`,
        );
        try {
          const candidate = await compactBudgetFile({ ...file, source: source.replace(/^```[A-Za-z]*\s*\n?/, "").replace(/\s*```$/, "") });
          validateCandidate(file, candidate, options.publicStorage);
          if (candidate.source.length >= file.source.length) throw new CandidateError("The module did not get smaller. Simplify duplicated code without dropping contracts.");
          state.candidates[state.candidates.indexOf(file)] = candidate;
          state.lastError = undefined;
        } catch (error) {
          state.lastError = error instanceof Error ? error.message.slice(0, 500) : "Invalid optimized source. Restore original behavior and syntax.";
        }
      }
      state.pending.shift();
      await save();
      if (await finish()) return state.candidates;
    }
  }
  throw new SourceBudgetError("The app still exceeds its safe source budget after two bounded simplification passes. No feature-reduced candidate was accepted.");
}
