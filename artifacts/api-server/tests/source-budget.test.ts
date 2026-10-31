import assert from "node:assert/strict";
import { test } from "node:test";
import { createContext, Script } from "node:vm";
import { assembleHtmlFiles, generateInPhases, type PhaseCheckpoint } from "../src/lib/apps-script/phased-generation";
import {
  compactBudgetFile, recoverSourceBudget, sourceBudgetFits, splitBudgetModules, SourceBudgetError,
  type BudgetFile, type SourceBudgetCheckpoint,
} from "../src/lib/apps-script/source-budget";

const code: BudgetFile = { name: "Code", type: "SERVER_JS", source: "function doGet(){return 17}function calculate(price,fee){return price-fee}" };
const response = (value: unknown) => ({ stop_reason: "end_turn" as const,
  content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value), citations: null }] });
const planFor = (files: BudgetFile[]) => JSON.stringify({ modules: files.map(file => ({ name: file.name, targetCharacters: 10000, reason: "Share repeated rendering" })) });
const bigFiles = (): BudgetFile[] => [
  { ...code },
  { name: "Index", type: "HTML", source: `<html><body>${Array.from({ length: 8 }, (_, i) => `<!-- sl:include:Panel${i} -->`).join("")}</body></html>` },
  ...Array.from({ length: 8 }, (_, i): BudgetFile => ({
    name: `Panel${i}`, type: "HTML", source: `<section id="panel${i}">${'<div class="row">Original row</div>'.repeat(1000)}</section>`,
  })),
];
const compactPanel = (name: string) => {
  const id = `panel${name.replace("Panel", "")}`;
  return `<section id="${id}"></section><script>document.getElementById("${id}").innerHTML='<div class="row">Original row</div>'.repeat(1000)</script>`;
};
const phaseName = (prompt: string) => prompt.match(/ASSIGNED MODULE: (\w+)/)![1];

test("normal in-budget apps do not call recovery, minify, split, or change existing source", async () => {
  const files: BudgetFile[] = [{ ...code }, { name: "Index", type: "HTML", source: "<html><body>Existing setup</body></html>" }];
  const original = structuredClone(files);
  assert.equal(await recoverSourceBudget({ files, brief: "Do not rewrite existing work.", plan: {},
    publicStorage: false, assemble: assembleHtmlFiles, save: async () => assert.fail("No checkpoint changes"),
    phase: async () => assert.fail("No LLM call"), report: async () => assert.fail("No recovery") }), files);
  assert.deepEqual(files, original);
});

test("all files remain checkpointed when the final assembled budget fails; error goes to Gemini and safe compaction succeeds", async () => {
  const files: BudgetFile[] = [{ ...code }, { name: "Index", type: "HTML", source: "<html><body><section id=\"entries\"></section><!-- sl:include:Client --></body></html>" },
    { name: "Client", type: "HTML", source: "<script>/*" + "preserved original comment ".repeat(9000) + "*/function load(){return 17}load();</script>" }];
  const plan = { title: "Equipment", contracts: "Preserve calculate(price,fee), load() and entries.", files: files.map(file => ({ name: file.name, type: file.type, responsibilities: file.name })) };
  const state: PhaseCheckpoint = { files: [], chunks: {} };
  const writes: string[] = [];
  let recoveryCalls = 0;
  const result = await generateInPhases("FIRST requirement: full CRUD. LAST requirement: retain 17.", async (system, messages) => {
    const prompt = String(messages[0].content);
    if (system.startsWith("Diagnose an oversized")) {
      recoveryCalls++;
      assert.equal(state.files.length, 3, "The final file must be saved before detecting budget failure");
      assert.match(prompt, /assembled app exceeded its safe source budget/);
      assert.match(prompt, /FIRST requirement/); assert.match(prompt, /LAST requirement/);
      return response(JSON.parse(planFor(files)));
    }
    if (prompt.startsWith("FINAL GUIDE")) return response({ guideSteps: [{ title: "Entries" }, { title: "Edit" }] });
    if (!prompt.includes("ASSIGNED FILE:")) return response(plan);
    const name = (JSON.parse(prompt.match(/ASSIGNED FILE: (.+)\n/)![1]) as { name: string }).name;
    writes.push(name);
    return response(files.find(file => file.name === name)!.source);
  }, undefined, undefined, false, { state, save: async () => {} });
  assert.deepEqual(writes, ["Code", "Index", "Client"]);
  assert.equal(recoveryCalls, 1);
  assert.deepEqual(state.files, files, "Original completed source must remain byte-for-byte unchanged");
  assert.ok(state.sourceBudget?.complete);
  assert.ok(result.files.find(file => file.name === "Client")!.source.length < 1000);
  const vm = createContext({});
  new Script(result.files.find(file => file.name === "Code")!.source).runInContext(vm);
  assert.equal(new Script("calculate(25,8)").runInContext(vm), 17);
});

test("smaller client modules preserve function hoisting, var hoisting, lexical TDZ and execution order", () => {
  const functions = Array.from({ length: 8 }, (_, i) => `function f${i}(){return ${JSON.stringify(String(i).repeat(9000))}}`).join("\n");
  const script = `var early=late;var late=27;let tdz;try{tdz=typeof later}catch(e){tdz="TDZ"}let later=17;window.result=[early,late,tdz,later,f7().length];${functions}`;
  const files: BudgetFile[] = [{ ...code }, { name: "Index", type: "HTML", source: "<html><body><!-- sl:include:Client --></body></html>" },
    { name: "Client", type: "HTML", source: `<script>"use strict";${script}</script>` }];
  const original = structuredClone(files);
  const split = splitBudgetModules(files);
  assert.ok(split.length > files.length);
  assert.ok(split.length <= 16);
  assert.deepEqual(files, original);
  const vm = createContext({ window: {} });
  new Script('"use strict";' + script).runInContext(vm);
  const expected = new Script("JSON.stringify(window.result)").runInContext(vm);
  const modules = createContext({ window: {} });
  const index = assembleHtmlFiles(split).find(file => file.name === "Index")!.source;
  for (const tag of index.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) new Script(tag[1]).runInContext(modules);
  assert.equal(new Script("JSON.stringify(window.result)").runInContext(modules), expected);
});

test("LLM simplification reduces real source, retains original modules and checkpoints progress for interrupted recovery", async () => {
  const files = bigFiles(), original = structuredClone(files);
  let checkpoint: SourceBudgetCheckpoint | undefined;
  let calls = 0;
  const optimizedNames: string[] = [];
  const run = (resume = false) => recoverSourceBudget({
    files, brief: "FIRST: retain every row, all prior changes and CRUD. LAST: keep calculations.", plan: { contracts: "Keep all interfaces" },
    publicStorage: false, assemble: assembleHtmlFiles, checkpoint,
    save: async state => { checkpoint = structuredClone(state); }, report: async () => {},
    phase: async (system, prompt) => {
      if (system.startsWith("Diagnose an oversized")) return planFor(files);
      assert.match(prompt, /FIRST:/); assert.match(prompt, /LAST:/);
      const name = phaseName(prompt);
      if (!resume && calls++ === 1) throw Object.assign(new Error("interrupted"), { name: "TimeoutError" });
      assert.ok(!optimizedNames.includes(name), "Do not rewrite an already optimized module after reconnecting");
      optimizedNames.push(name);
      return compactPanel(name);
    },
  });
  await assert.rejects(run(), /interrupted/);
  assert.ok(checkpoint?.pending?.length);
  assert.equal(optimizedNames.length, 1);
  const recovered = await run(true);
  assert.ok(sourceBudgetFits(recovered, assembleHtmlFiles));
  assert.deepEqual(files, original);
  assert.equal(recovered.find(file => file.name === "Code")!.source, (await compactBudgetFile(code)).source);
  const llmCalls = optimizedNames.length;
  await run(true);
  assert.equal(optimizedNames.length, llmCalls, "Completed optimization is reused rather than re-requested");
});

test("feature-dropping and invalid source are rejected, diagnostics return to the LLM, retries stop and originals survive", async () => {
  const files = bigFiles(), original = structuredClone(files);
  let checkpoint: SourceBudgetCheckpoint | undefined;
  let sawDiagnostic = false;
  await assert.rejects(recoverSourceBudget({
    files, brief: "Preserve every feature and ID.", plan: {}, publicStorage: true, assemble: assembleHtmlFiles,
    save: async state => { checkpoint = structuredClone(state); }, report: async () => {},
    phase: async (system, prompt) => {
      if (system.startsWith("Diagnose an oversized")) return planFor(files);
      if (prompt.includes("removed an existing selectors contract")) sawDiagnostic = true;
      return "<section>Missing required IDs</section>";
    },
  }), error => error instanceof SourceBudgetError && error.code === "generation_source_budget");
  assert.ok(sawDiagnostic);
  assert.equal(checkpoint?.passes, 2);
  assert.ok(!checkpoint?.complete);
  assert.deepEqual(files, original);
  assert.ok(checkpoint!.candidates.filter(file => file.name.startsWith("Panel")).every(file => /id="panel\d"/.test(file.source)));
});

test("daily provider quotas are propagated instead of retried as a code-size problem", async () => {
  const files = bigFiles(), original = structuredClone(files);
  const quota = Object.assign(new Error("Daily quota exhausted"), { status: 429, dailyQuota: true });
  let calls = 0;
  await assert.rejects(recoverSourceBudget({ files, brief: "Full requirements.", plan: {}, publicStorage: false, assemble: assembleHtmlFiles,
    save: async () => {}, report: async () => {}, phase: async () => { calls++; throw quota; } }), error => error === quota);
  assert.equal(calls, 1);
  assert.deepEqual(files, original);
});
