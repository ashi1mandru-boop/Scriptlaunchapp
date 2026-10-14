import assert from "node:assert/strict";
import { test } from "node:test";
import { Script, createContext } from "node:vm";
import { attachSheetStorage, hasEditablePublicSheet, isPublicApp, PUBLIC_MANIFEST, sheetStorageSource, stripSheetLink } from "../src/lib/apps-script/sheet-storage";
import { PRIVATE_MANIFEST, describeCapabilities, type GeneratedApp } from "../src/lib/apps-script/generate";
import { createReviewDraft, validateReviewDraft } from "../src/lib/apps-script/review";
import { authenticationInstructions } from "../src/lib/apps-script/capture-help";

function harness() {
  const properties = new Map<string, string>();
  const tables = new Map<string, { rows: unknown[][] }>();
  let creates = 0, shares = 0, released = 0, failSharing = false;
  const table = (name: string) => {
    const state = { rows: [] as unknown[][] }; tables.set(name, state);
    return {
      getLastRow: () => state.rows.length,
      appendRow: (row: unknown[]) => state.rows.push([...row]),
      setFrozenRows: () => {},
      deleteRow: (row: number) => state.rows.splice(row - 1, 1),
      getRange: (start: number | string, _col?: number, count?: number) => ({
        setNumberFormat: () => {},
        getValues: () => state.rows.slice(Number(start) - 1, Number(start) - 1 + count!).map(row => [...row]),
        setValues: (rows: unknown[][]) => { state.rows[Number(start) - 1] = [...rows[0]]; },
      }),
    };
  };
  const objects = new Map<string, ReturnType<typeof table>>();
  const book = {
    getId: () => "project-sheet",
    getUrl: () => "https://docs.google.com/spreadsheets/d/project-sheet/edit",
    getSheetByName: (name: string) => objects.get(name),
    getSheets: () => [],
    insertSheet: (name: string) => { const value = table(name); objects.set(name, value); return value; },
  };
  const context = createContext({
    LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => { released++; } }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (key: string) => properties.get(key), setProperty: (key: string, value: string) => properties.set(key, value) }) },
    SpreadsheetApp: { create: () => { creates++; return book; }, openById: (id: string) => { assert.equal(id, "project-sheet"); return book; } },
    Drive: { Permissions: { create: (permission: { type: string; role: string; allowFileDiscovery: boolean }, id: string) => {
      assert.equal(permission.type, "anyone"); assert.equal(permission.role, "writer");
      assert.equal(permission.allowFileDiscovery, false); assert.equal(id, "project-sheet");
      shares++; if (failSharing) throw new Error("Public sharing restricted");
    } } },
    Utilities: { getUuid: () => "record-" + Math.random() },
  });
  new Script(sheetStorageSource("Demo <records>")).runInContext(context);
  return { context, properties, tables, counts: () => ({ creates, shares, released }), setFailSharing: (fail: boolean) => { failSharing = fail; } };
}

test("public policy supports signed-out visitors, owner execution and limited Sheet/Drive-file scopes", () => {
  assert.equal(PUBLIC_MANIFEST.webapp.access, "ANYONE_ANONYMOUS");
  assert.equal(PUBLIC_MANIFEST.webapp.executeAs, "USER_DEPLOYING");
  assert.ok(!PUBLIC_MANIFEST.oauthScopes.some(scope => scope.endsWith("/drive")));
  assert.equal(PUBLIC_MANIFEST.dependencies.enabledAdvancedServices[0].serviceId, "drive");
});

test("spreadsheet data survives helper reload, and add/edit/delete use one dedicated anyone-with-link Editor sheet", () => {
  const h = harness();
  assert.deepEqual(h.counts(), { creates: 0, shares: 0, released: 0 }, "Defining source does not write to Google");
  const id = new Script('ScriptLaunchData.add("Entries", {text:"=IMPORTXML(secret)", amount:17}).id').runInContext(h.context);
  assert.equal(new Script('getProjectDataSheetLink()').runInContext(h.context), "https://docs.google.com/spreadsheets/d/project-sheet/edit");
  new Script(sheetStorageSource("Updated title")).runInContext(h.context);
  const records = JSON.parse(new Script('JSON.stringify(ScriptLaunchData.list("Entries"))').runInContext(h.context));
  assert.equal(records[0].id, id); assert.equal(records[0].text, "=IMPORTXML(secret)");
  assert.ok(String(h.tables.get("Entries")!.rows[1][3]).startsWith("{"), "User values are stored as JSON, never as sheet formulas");
  h.context.recordId = id;
  new Script('ScriptLaunchData.update("Entries", recordId, {text:"Updated", amount:23})').runInContext(h.context);
  assert.equal(new Script('ScriptLaunchData.list("Entries")[0].amount').runInContext(h.context), 23);
  new Script('ScriptLaunchData.remove("Entries", recordId)').runInContext(h.context);
  assert.equal(new Script('ScriptLaunchData.list("Entries").length').runInContext(h.context), 0);
  assert.equal(h.counts().creates, 1); assert.equal(h.counts().shares, 1);
  assert.ok(h.counts().released >= 6);
});

test("failed public sharing remains explicit and retry cannot create duplicate spreadsheets", () => {
  const h = harness(); h.setFailSharing(true);
  assert.throws(() => new Script('initializeProjectData()').runInContext(h.context), /Public sharing restricted/);
  assert.equal(h.counts().creates, 1); assert.equal(h.counts().released, 1);
  h.setFailSharing(false);
  new Script('initializeProjectData()').runInContext(h.context);
  assert.equal(h.counts().creates, 1); assert.equal(h.counts().shares, 2);
});

test("existing initialized sheets retain their current sharing and are not recreated", () => {
  const h = harness();
  h.properties.set("scriptlaunch:data-sheet-id", "project-sheet");
  h.properties.set("scriptlaunch:data-sheet-public", "yes");
  new Script("initializeProjectData()").runInContext(h.context);
  assert.equal(h.counts().creates, 0);
  assert.equal(h.counts().shares, 0);
});

test("invalid or missing records fail explicitly, record metadata cannot be overwritten", () => {
  const h = harness();
  assert.throws(() => new Script('ScriptLaunchData.add("../bad", {})').runInContext(h.context), /Invalid data table/);
  assert.throws(() => new Script('ScriptLaunchData.add("Entries", null)').runInContext(h.context), /Record must/);
  assert.throws(() => new Script('ScriptLaunchData.update("Entries","missing",{text:"x"})').runInContext(h.context), /Record not found/);
  assert.throws(() => new Script('ScriptLaunchData.remove("Entries","missing")').runInContext(h.context), /Record not found/);
  assert.notEqual(new Script('ScriptLaunchData.add("Entries",{id:"fake",createdAt:"fake"}).id').runInContext(h.context), "fake");
});

test("storage source and sheet link are in the exact signed review, while old private sources stay private", () => {
  const base: GeneratedApp = { title: "Demo", files: [
    { name: "Code", type: "SERVER_JS", source: 'function doGet(){return HtmlService.createHtmlOutputFromFile("Index")}' },
    { name: "Index", type: "HTML", source: '<html><body><main>Entries</main></body></html>' },
    { name: "appsscript", type: "JSON", source: JSON.stringify(PUBLIC_MANIFEST) },
  ] };
  const app = attachSheetStorage(base);
  assert.equal(app.files.filter(file => file.name === "ScriptLaunchData").length, 1);
  const index = app.files.find(file => file.name === "Index")!.source;
  assert.match(index, /Open Google Sheet/); assert.match(index, /getProjectDataSheetLink/);
  assert.equal(stripSheetLink(index), base.files[1].source.replace("</body>", "\n</body>"));
  assert.equal(isPublicApp(app), true);
  assert.equal(hasEditablePublicSheet(app), true);
  assert.match(describeCapabilities(app.files)[0].description, /Editor access.*view, edit or delete/);
  const legacy = structuredClone(app);
  legacy.files.find(file => file.name === "ScriptLaunchData")!.source = sheetStorageSource("Legacy").replace('role: "writer"', 'role: "reader"');
  assert.equal(hasEditablePublicSheet(legacy), false);
  assert.match(describeCapabilities(legacy.files)[0].description, /direct sheet editing stays restricted/);
  const draft = createReviewDraft("owner", app);
  assert.doesNotThrow(() => validateReviewDraft("owner", draft));
  assert.match(describeCapabilities(app.files)[0].description, /Anyone.*without Google sign-in/);
  const changed = structuredClone(draft);
  changed.files.find(file => file.name === "appsscript")!.source = JSON.stringify(PRIVATE_MANIFEST);
  assert.throws(() => validateReviewDraft("owner", changed), /changed/);
  assert.equal(isPublicApp(changed), false);
  assert.match(authenticationInstructions([], true), /OWNER.*initializeProjectData/);
  assert.match(authenticationInstructions([], true), /Visitors.*without Google sign-in/);
  assert.match(authenticationInstructions([], true), /Anyone with the link — Editor/);
  assert.match(authenticationInstructions([], true, false), /not directly editable/);
  assert.match(authenticationInstructions([]), /private app/);
});
