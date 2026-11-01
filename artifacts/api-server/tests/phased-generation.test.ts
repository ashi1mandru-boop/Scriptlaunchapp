import assert from "node:assert/strict";
import { test } from "node:test";
import type { Message } from "@anthropic-ai/sdk/resources/messages";
import { assembleHtmlFiles, generateInPhases, type PhaseCheckpoint } from "../src/lib/apps-script/phased-generation";

const plan = {
  title: "Equipment",
  contracts: "listItems():[{id,name}]; #entries contains the list; load() initializes it; maximum 17 items.",
  files: [
    { name: "Code", type: "SERVER_JS", responsibilities: "doGet and all persistent add/edit/delete operations; enforce 17 items." },
    { name: "Index", type: "HTML", responsibilities: "Page shell, #entries and #form; include Styles then Client." },
    { name: "Styles", type: "HTML", responsibilities: "Responsive CSS." },
    { name: "Client", type: "HTML", responsibilities: "Loading, failure handling, list and create/edit/delete controls." },
  ],
  guideSteps: [
    { title: "Add", instruction: "Add an item.", targetSelector: "#form" },
    { title: "Manage", instruction: "Review and edit items.", targetSelector: "#entries" },
  ],
};
const sources = [
  'function doGet(){return HtmlService.createHtmlOutputFromFile("Index")}',
  '<html><head><!-- sl:include:Styles --></head><body><form id="form"></form><section id="entries"></section><!-- sl:include:Client --></body></html>',
  "<style>body{color:navy}</style>",
  "<script>function load(){return 17}load();</script>",
];

test("simple form uses four calls with small metadata budgets and reuses completed files on resume", async () => {
  const state: PhaseCheckpoint = { files: [], chunks: {} };
  const simplePlan = { title: "Members", contracts: "listItems(): array; #form; #entries; maximum 17 members.",
    files: [
      { name: "Code", type: "SERVER_JS", responsibilities: "Persistent CRUD with 17 member limit." },
      { name: "Index", type: "HTML", responsibilities: "Complete responsive form, styles, list and client CRUD." },
    ] };
  const calls: string[] = [];
  const request = async (system: string, messages: { content: unknown }[], outputTokens?: number) => {
    const prompt = String(messages[0].content);
    if (prompt.startsWith("FINAL GUIDE")) {
      calls.push("guide");
      assert.equal(outputTokens, 2048);
      assert.match(prompt, /id="form"/);
      return response({ guideSteps: plan.guideSteps });
    }
    assert.match(prompt, /Preserve full CRUD and maximum 17 members/);
    if (!prompt.includes("ASSIGNED FILE:")) {
      calls.push("plan");
      assert.match(system, /prefer exactly Code/);
      assert.match(system, /never omit features/);
      assert.equal(outputTokens, 4096);
      return response(simplePlan);
    }
    const file = JSON.parse(prompt.match(/ASSIGNED FILE: (.+)\n/)![1]) as { name: string };
    calls.push(file.name);
    assert.equal(outputTokens, undefined, "Do not reduce source output capacity and force extra continuations");
    return response(file.name === "Code" ? sources[0] : '<html><body><form id="form"></form><section id="entries"></section><script>function load(){return 17}load()</script></body></html>');
  };
  const run = () => generateInPhases("Preserve full CRUD and maximum 17 members", request, undefined, undefined, false, { state, save: async () => {} });
  const app = await run();
  assert.deepEqual(calls, ["plan", "Code", "Index", "guide"]);
  assert.equal(app.files.length, 2);
  const saved = structuredClone(state.files);
  await run();
  assert.deepEqual(calls, ["plan", "Code", "Index", "guide"], "A completed checkpoint incurs no new AI calls");
  assert.deepEqual(state.files, saved);
});

test("large completed files use compact interfaces and a continuation tail without dropping requirements or saved source", async () => {
  const state: PhaseCheckpoint = { files: [], chunks: {} };
  const checkpoint = { state, save: async () => {} };
  let clientCalls = 0;
  const bigCode = "/*" + "x".repeat(45000) + "*/\n" + sources[0];
  const bigIndex = sources[1].replace("</head>", "<style>/*" + "x".repeat(45000) + "*/</style></head>");
  const result = await generateInPhases("FIRST REQUIRED FEATURE. Full CRUD. LAST REQUIRED FEATURE.", async (_system, messages) => {
    const prompt = String(messages[0].content);
    if (prompt.startsWith("FINAL GUIDE")) {
      assert.ok(prompt.length < 15000);
      return response({ guideSteps: plan.guideSteps });
    }
    if (!prompt.includes("ASSIGNED FILE:")) return response(plan);
    const assigned = JSON.parse(prompt.match(/ASSIGNED FILE: (.+)\n/)![1]) as { name: string };
    assert.match(prompt, /FIRST REQUIRED FEATURE/);
    assert.match(prompt, /LAST REQUIRED FEATURE/);
    if (assigned.name === "Code") return response(bigCode);
    if (assigned.name === "Index") return response(bigIndex);
    if (assigned.name === "Client") {
      assert.ok(prompt.length < 16000);
      assert.match(prompt, /doGet/);
      assert.match(prompt, /entries/);
      if (clientCalls++ === 0) return response("<script>/*" + "y".repeat(45000) + "*/\n", "max_tokens");
      const prefix = String(messages.find(message => message.role === "assistant")?.content);
      assert.match(prefix, /EXACT TAIL/);
      assert.ok(prefix.length < 20000);
      return response("function load(){return 17}load();</script>");
    }
    return response(sources[2]);
  }, undefined, undefined, true, checkpoint);
  assert.equal(result.files.find(file => file.name === "Code")?.source, bigCode);
  assert.ok(result.files.find(file => file.name === "Client")!.source.includes("y".repeat(45000)));
});

test("Gemini receives invalid-JSON and source-syntax diagnostics and repairs only the failed phase", async () => {
  const checkpoint = { state: { files: [], chunks: {} } as PhaseCheckpoint, save: async () => {} };
  let planned = false, repaired = false, planRepairs = 0, codeWrites = 0;
  const result = await generateInPhases("Preserve add/edit/delete and all equipment requirements.", async (system, messages) => {
    const prompt = String(messages[0].content);
    if (prompt.startsWith("FINAL GUIDE")) return response({ guideSteps: plan.guideSteps });
    if (system.startsWith("Repair ONLY")) {
      assert.match(prompt, /VALIDATION ERROR: SyntaxError/);
      assert.match(prompt, /REJECTED SOURCE/);
      assert.match(prompt, /Preserve add\/edit\/delete/);
      repaired = true;
      return response(sources[0]);
    }
    if (!prompt.includes("ASSIGNED FILE:")) {
      if (!planned) { planned = true; return response("{broken"); }
      planRepairs++;
      assert.match(prompt, /VALIDATION ERROR/);
      return response(plan);
    }
    const assigned = JSON.parse(prompt.match(/ASSIGNED FILE: (.+)\n/)![1]) as { name: string };
    if (assigned.name === "Code") { codeWrites++; return response('function doGet(){return "unfinished"'); }
    return response(sources[plan.files.findIndex(file => file.name === assigned.name)]);
  }, undefined, undefined, true, checkpoint);
  assert.equal(planRepairs, 1);
  assert.equal(codeWrites, 1);
  assert.ok(repaired);
  assert.equal(result.files.find(file => file.name === "Code")?.source, sources[0]);
});

test("a timed-out file resumes in smaller sections without rewriting the plan or completed files", async () => {
  let disk: PhaseCheckpoint = { files: [], chunks: {} };
  let interrupted = false;
  const calls: string[] = [];
  const first = { state: structuredClone(disk), save: async () => { disk = structuredClone(first.state); } };
  await assert.rejects(generateInPhases("Build complete equipment CRUD.", async (_system, messages) => {
    const prompt = String(messages[0].content);
    if (!prompt.includes("ASSIGNED FILE:")) { calls.push("plan"); return response(plan); }
    const assigned = JSON.parse(prompt.match(/ASSIGNED FILE: (.+)\n/)![1]) as { name: string };
    calls.push(assigned.name);
    if (assigned.name === "Client") { interrupted = true; throw new DOMException("Provider timed out", "TimeoutError"); }
    return response(sources[plan.files.findIndex(file => file.name === assigned.name)]);
  }, undefined, undefined, true, first), /timed out/);
  assert.ok(interrupted);
  assert.deepEqual(disk.files.map(file => file.name), ["Code", "Index", "Styles"]);
  assert.equal(disk.chunks["file:Client"].small, true);
  const second = { state: structuredClone(disk), save: async () => { disk = structuredClone(second.state); } };
  let sections = 0;
  const app = await generateInPhases("Build complete equipment CRUD.", async (system, messages, tokens) => {
    const prompt = String(messages[0].content);
    if (prompt.startsWith("FINAL GUIDE")) { calls.push("guide"); return response({ guideSteps: plan.guideSteps }); }
    assert.match(system, /RECOVERY MODE/);
    assert.equal(tokens, 2048);
    calls.push("Client-section");
    if (sections++ === 0) return response("<script>function load(){return 17}\nSCRIPTLAUNCH_MORE");
    assert.ok(messages.some(message => message.role === "assistant" && String(message.content).includes("function load")));
    return response("load();</script>\nSCRIPTLAUNCH_DONE");
  }, undefined, undefined, true, second);
  assert.deepEqual(calls, ["plan", "Code", "Index", "Styles", "Client", "Client-section", "Client-section", "guide"]);
  assert.match(app.files.find(file => file.name === "Index")!.source, /load\(\);<\/script>/);
  assert.ok(!app.files.some(file => /SCRIPTLAUNCH_(MORE|DONE)/.test(file.source)));
});

test("a help timeout keeps every source file and requests only help on recovery", async () => {
  let disk: PhaseCheckpoint = { files: [], chunks: {} };
  const checkpoint = { state: disk, save: async () => { disk = structuredClone(checkpoint.state); } };
  await assert.rejects(generateInPhases("Build complete equipment CRUD.", async (_system, messages) => {
    const prompt = String(messages[0].content);
    if (prompt.startsWith("FINAL GUIDE")) throw new DOMException("Help timed out", "TimeoutError");
    if (!prompt.includes("ASSIGNED FILE:")) return response(plan);
    const assigned = JSON.parse(prompt.match(/ASSIGNED FILE: (.+)\n/)![1]) as { name: string };
    return response(sources[plan.files.findIndex(file => file.name === assigned.name)]);
  }, undefined, undefined, true, checkpoint), /Help timed out/);
  assert.equal(disk.files.length, 4);
  let calls = 0;
  const resumed = { state: structuredClone(disk), save: async () => {} };
  await generateInPhases("Build complete equipment CRUD.", async (_system, messages) => {
    calls++;
    assert.ok(String(messages[0].content).startsWith("FINAL GUIDE"));
    return response({ guideSteps: plan.guideSteps });
  }, undefined, undefined, true, resumed);
  assert.equal(calls, 1);
});

test("unsafe public storage is repaired once before dependent files and final help", async () => {
  let repaired = false;
  const stages: string[] = [];
  await generateInPhases("Build an equipment tracker with add/edit/delete.", async (system, messages) => {
    const prompt = String(messages[0].content);
    if (system.startsWith("You repair ONE")) {
      assert.match(prompt, /APPROVED PLAN/);
      assert.match(prompt, /SpreadsheetApp/);
      repaired = true;
      return response(sources[0] + ';function listItems(){return ScriptLaunchData.list("Items")}');
    }
    if (prompt.startsWith("FINAL GUIDE")) return response({ guideSteps: plan.guideSteps });
    if (!prompt.includes("ASSIGNED FILE:")) return response(plan);
    const assigned = JSON.parse(prompt.match(/ASSIGNED FILE: (.+)\n/)![1]) as { name: string };
    if (assigned.name === "Code") return response(sources[0] + ';var sheet=SpreadsheetApp.create("unsafe")');
    assert.ok(repaired);
    assert.ok(!prompt.includes('SpreadsheetApp.create("unsafe")'));
    return response(sources[plan.files.findIndex(file => file.name === assigned.name)]);
  }, undefined, async stage => { stages.push(stage); });
  assert.ok(repaired);
  assert.ok(stages.includes("repairing"));
});

test("persistent public-storage violations stop after one repair without a deployable result", async () => {
  let attempts = 0;
  await assert.rejects(generateInPhases("Build a tracker.", async (system, messages) => {
    const prompt = String(messages[0].content);
    if (!prompt.includes("ASSIGNED FILE:")) return response(plan);
    if (system.startsWith("You repair ONE")) attempts++;
    return response('function doGet(){return HtmlService.createHtmlOutputFromFile("Index")} var unsafe=PropertiesService.getScriptProperties()');
  }), /storage repair could not satisfy/);
  assert.equal(attempts, 1);
});

test("existing private projects are not silently converted to public-demo storage", async () => {
  const privateCode = sources[0] + ';function listItems(){return SpreadsheetApp.openById("existing").getSheets()[0].getDataRange().getValues()}';
  const result = await generateInPhases("Preserve this private project's storage.", async (system, messages) => {
    assert.ok(!system.startsWith("You repair ONE"));
    const prompt = String(messages[0].content);
    if (prompt.startsWith("FINAL GUIDE")) return response({ guideSteps: plan.guideSteps });
    if (!prompt.includes("ASSIGNED FILE:")) return response(plan);
    const assigned = JSON.parse(prompt.match(/ASSIGNED FILE: (.+)\n/)![1]) as { name: string };
    return response(assigned.name === "Code" ? privateCode : sources[plan.files.findIndex(file => file.name === assigned.name)]);
  }, undefined, undefined, false);
  assert.equal(result.files.find(file => file.name === "Code")?.source, privateCode);
});
function response(value: unknown, stop_reason: Message["stop_reason"] = "end_turn") {
  return { content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value), citations: null }], stop_reason };
}

test("file phases share the full brief and actual interfaces; help is written against assembled source", async () => {
  const brief = "FIRST requirement: add/edit/delete. " + "Context. ".repeat(4000) + "LAST requirement: maximum 17.";
  let calls = 0;
  const result = await generateInPhases(brief, async (system, messages) => {
    assert.equal(messages.length, 1);
    const prompt = String(messages[0].content);
    if (prompt.startsWith("FINAL GUIDE")) {
      calls++;
      assert.ok(prompt.includes(sources[2]));
      assert.ok(prompt.includes(sources[3]));
      assert.ok(!prompt.includes("sl:include:"));
      return response({ guideSteps: plan.guideSteps });
    }
    assert.ok(prompt.startsWith(brief), "Every phase receives the full prepared requirements");
    assert.match(system, /bounded phase token budget/);
    if (calls++ === 0) return response(plan);
    assert.match(prompt, /maximum 17 items/);
    if (calls > 2) assert.ok(prompt.includes(sources[0]), "Clients receive the actual server response contract");
    const file = plan.files[calls - 2];
    assert.ok(prompt.includes(`ASSIGNED FILE: ${JSON.stringify(file)}`));
    return response(sources[calls - 2]);
  });
  assert.equal(calls, 6);
  assert.equal(result.files.length, 4);
  const index = result.files.find(file => file.name === "Index")!.source;
  assert.ok(index.includes(sources[2]));
  assert.ok(index.includes(sources[3]));
  assert.ok(!index.includes("sl:include:"));
  assert.deepEqual(result.guideSteps, plan.guideSteps);
});

test("progress publishes real partial pages before help, with monotonic file counts", async () => {
  const counts: number[] = [];
  let htmlBeforeHelp = false, helpStarted = false;
  await generateInPhases("Build a task tracker.", async (_system, messages) => {
    const prompt = String(messages[0].content);
    if (prompt.startsWith("FINAL GUIDE")) {
      helpStarted = true;
      assert.ok(htmlBeforeHelp, "Preview must be available before final help and validation");
      return response({ guideSteps: plan.guideSteps });
    }
    if (!prompt.includes("ASSIGNED FILE:")) return response(plan);
    const assigned = JSON.parse(prompt.match(/ASSIGNED FILE: (.+)\n/)![1]) as { name: string };
    return response(sources[plan.files.findIndex(file => file.name === assigned.name)]);
  }, undefined, async (_stage, _message, snapshot) => {
    if (!snapshot) return;
    counts.push(snapshot.completedFiles);
    assert.equal(snapshot.totalFiles, 4);
    const index = snapshot.files.find(file => file.name === "Index");
    if (index) {
      assert.ok(!helpStarted);
      assert.ok(!index.source.includes("sl:include:"));
      assert.ok(index.source.includes('id="form"'));
      htmlBeforeHelp = true;
    }
  });
  assert.deepEqual(counts, [0, 1, 2, 3, 4]);
});

test("independent fragments run two at a time only after authoritative interfaces exist", async () => {
  let active = 0, peak = 0, coreReady = 0;
  await generateInPhases("Build a task tracker.", async (_system, messages) => {
    const prompt = String(messages[0].content);
    if (prompt.startsWith("FINAL GUIDE")) return response({ guideSteps: plan.guideSteps });
    if (!prompt.includes("ASSIGNED FILE:")) return response(plan);
    const assigned = JSON.parse(prompt.match(/ASSIGNED FILE: (.+)\n/)![1]) as { name: string };
    if (["Code", "Index"].includes(assigned.name)) coreReady++;
    else {
      assert.equal(coreReady, 2);
      active++; peak = Math.max(peak, active);
      await new Promise(resolve => setTimeout(resolve, 10));
      active--;
    }
    return response(sources[plan.files.findIndex(file => file.name === assigned.name)]);
  });
  assert.equal(peak, 2);
});

test("a truncated file is continued independently before the next file starts", async () => {
  let calls = 0;
  const file = sources[0];
  const cut = 45;
  await generateInPhases("Build equipment with a 17-item maximum.", async (_system, messages) => {
    calls++;
    if (String(messages[0].content).startsWith("FINAL GUIDE")) return response({ guideSteps: plan.guideSteps });
    if (calls === 1) return response(plan);
    if (calls === 2) return response(file.slice(0, cut), "max_tokens");
    if (calls === 3) {
      assert.equal(messages[1].content, file.slice(0, cut));
      return response(file.slice(cut));
    }
    assert.equal(messages.length, 1);
    return response(sources[calls - 3]);
  });
  assert.equal(calls, 7);
});

test("phase failure stops the pipeline; oversized files, oversized plans and cancellation cannot return an app", async () => {
  let calls = 0;
  await assert.rejects(generateInPhases("Build equipment.", async () => {
    if (++calls === 1) return response(plan);
    return response("x".repeat(150001));
  }), /oversized file/);
  assert.equal(calls, 2);
  await assert.rejects(generateInPhases("Build equipment.", async () => response({ ...plan, contracts: "x".repeat(12001) })), /plan exceeded/);
  const controller = new AbortController();
  calls = 0;
  await assert.rejects(generateInPhases("Build equipment.", async () => {
    calls++;
    controller.abort();
    return response(plan);
  }, controller.signal), { name: "AbortError" });
  assert.equal(calls, 1);
});

test("missing, circular or non-HTML includes fail; nested includes resolve without executing source", () => {
  const index = { name: "Index", type: "HTML" as const, source: "<!-- sl:include:Styles -->" };
  assert.throws(() => assembleHtmlFiles([index]), /Invalid or circular/);
  assert.throws(() => assembleHtmlFiles([index, { name: "Styles", type: "HTML", source: "<!-- sl:include:Index -->" }]), /circular/);
  assert.throws(() => assembleHtmlFiles([index, { name: "Styles", type: "SERVER_JS", source: "throw Error()" }]), /Invalid/);
  assert.equal(assembleHtmlFiles([index, { name: "Styles", type: "HTML", source: "color $&" }])[0].source, "color $&");
});

test("server and DOM interfaces are generated before client files even if the planner lists clients first", async () => {
  const scrambled = { ...plan, files: [plan.files[3], plan.files[1], plan.files[0], plan.files[2]] };
  const seen: string[] = [];
  const result = await generateInPhases("Build a persistent equipment tracker.", async (_system, messages) => {
    const prompt = String(messages[0].content);
    if (prompt.startsWith("FINAL GUIDE")) return response({ guideSteps: plan.guideSteps });
    if (!prompt.includes("ASSIGNED FILE:")) return response(scrambled);
    const assigned = JSON.parse(prompt.match(/ASSIGNED FILE: (.+)\n/)![1]) as { name: string };
    seen.push(assigned.name);
    if (assigned.name === "Client") {
      assert.ok(prompt.includes(sources[0]));
      assert.ok(prompt.includes(sources[1]));
    }
    return response(sources[plan.files.findIndex(file => file.name === assigned.name)]);
  });
  assert.deepEqual(seen, ["Code", "Index", "Client", "Styles"]);
  assert.ok(result.files.find(file => file.name === "Index")!.source.includes(sources[3]));
});

test("phase context limits stop oversized UTF-8 input before a provider request", async () => {
  let calls = 0;
  await assert.rejects(generateInPhases("界".repeat(34000), async () => {
    calls++;
    return response(plan);
  }), /safe context budget/);
  assert.equal(calls, 0);
});
