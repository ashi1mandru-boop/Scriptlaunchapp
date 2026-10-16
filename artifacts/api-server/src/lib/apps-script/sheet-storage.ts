import type { GeneratedApp } from "./generate";
import { MOVE_TO_PROJECT_TOOLBAR } from "./project-toolbar";

export const PUBLIC_MANIFEST = {
  timeZone: "Etc/UTC",
  runtimeVersion: "V8",
  exceptionLogging: "STACKDRIVER",
  webapp: { access: "ANYONE_ANONYMOUS", executeAs: "USER_DEPLOYING" },
  oauthScopes: [
    "https://www.googleapis.com/auth/spreadsheets",
    "https://www.googleapis.com/auth/drive.file",
  ],
  dependencies: {
    enabledAdvancedServices: [{ userSymbol: "Drive", serviceId: "drive", version: "v3" }],
  },
};

export function isPublicApp(app: Pick<GeneratedApp, "files">) {
  try {
    const manifest = JSON.parse(app.files.find(file => file.name === "appsscript")?.source ?? "{}");
    return manifest.webapp?.access === "ANYONE_ANONYMOUS" && manifest.webapp?.executeAs === "USER_DEPLOYING";
  } catch { return false; }
}

export function hasEditablePublicSheet(app: Pick<GeneratedApp, "files">) {
  return app.files.some(file => file.name === "ScriptLaunchData" && /\brole:\s*["']writer["']/.test(file.source));
}

// This source is reviewed and uploaded unchanged. No spreadsheet is created
// during generation or screenshot capture. The owner authorizes setup once.
export function sheetStorageSource(title: string) {
  return `var ScriptLaunchData = (function () {
  var NAME = ${JSON.stringify(title + " — project data").replace(/</g, "\\u003c")};
  function withSheet_(work) {
    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      var props = PropertiesService.getScriptProperties();
      var id = props.getProperty("scriptlaunch:data-sheet-id");
      var book;
      if (id) {
        book = SpreadsheetApp.openById(id);
      } else {
        book = SpreadsheetApp.create(NAME);
        id = book.getId();
        // Persist immediately: retrying failed sharing must not create duplicates.
        props.setProperty("scriptlaunch:data-sheet-id", id);
      }
      if (props.getProperty("scriptlaunch:data-sheet-public") !== "yes") {
        // Google Drive calls the "Editor" sharing role "writer".
        // This adds general access without changing the creator's ownership.
        Drive.Permissions.create({type: "anyone", role: "writer", allowFileDiscovery: false}, id);
        props.setProperty("scriptlaunch:data-sheet-public", "yes");
      }
      return work(book);
    } finally { lock.releaseLock(); }
  }
  function table_(book, name) {
    if (typeof name !== "string" || !/^[A-Za-z][A-Za-z0-9 _-]{0,50}$/.test(name)) throw new Error("Invalid data table.");
    var sheet = book.getSheetByName(name);
    if (!sheet) {
      var initial = book.getSheets();
      if (initial.length === 1 && initial[0].getLastRow() === 0) {
        sheet = initial[0]; sheet.setName(name);
      } else { sheet = book.insertSheet(name); }
      sheet.appendRow(["Record ID", "Created at", "Updated at", "Record data (JSON)"]);
      sheet.setFrozenRows(1);
      sheet.getRange("A:D").setNumberFormat("@");
    }
    return sheet;
  }
  function clean_(record) {
    if (!record || typeof record !== "object" || Array.isArray(record)) throw new Error("Record must be an object.");
    var copy = {};
    Object.keys(record).forEach(function(key) {
      if (["__proto__", "constructor", "prototype", "id", "createdAt", "updatedAt"].indexOf(key) !== -1) return;
      copy[key] = record[key];
    });
    var json = JSON.stringify(copy);
    if (!json || json.length > 30000) throw new Error("Record is too large for one sheet cell.");
    return JSON.parse(json);
  }
  function rows_(sheet) {
    return sheet.getLastRow() <= 1 ? [] : sheet.getRange(2, 1, sheet.getLastRow() - 1, 4).getValues();
  }
  function record_(row) {
    var data = JSON.parse(String(row[3]));
    data.id = String(row[0]); data.createdAt = String(row[1]); data.updatedAt = String(row[2]);
    return data;
  }
  return {
    url: function() { return withSheet_(function(book) { return book.getUrl(); }); },
    list: function(name) { return withSheet_(function(book) { return rows_(table_(book, name)).map(record_); }); },
    add: function(name, data) {
      var value = clean_(data);
      return withSheet_(function(book) {
        var now = new Date().toISOString();
        var row = [Utilities.getUuid(), now, now, JSON.stringify(value)];
        table_(book, name).appendRow(row);
        return record_(row);
      });
    },
    update: function(name, id, changes) {
      var patch = clean_(changes);
      return withSheet_(function(book) {
        var sheet = table_(book, name), rows = rows_(sheet);
        for (var i = 0; i < rows.length; i++) {
          if (String(rows[i][0]) === String(id)) {
            var value = clean_(record_(rows[i]));
            Object.keys(patch).forEach(function(key) { value[key] = patch[key]; });
            var row = [String(id), String(rows[i][1]), new Date().toISOString(), JSON.stringify(clean_(value))];
            sheet.getRange(i + 2, 1, 1, 4).setValues([row]);
            return record_(row);
          }
        }
        throw new Error("Record not found. Refresh the app before editing.");
      });
    },
    remove: function(name, id) {
      return withSheet_(function(book) {
        var sheet = table_(book, name), rows = rows_(sheet);
        for (var i = 0; i < rows.length; i++) {
          if (String(rows[i][0]) === String(id)) { sheet.deleteRow(i + 2); return true; }
        }
        throw new Error("Record not found. Refresh the app before deleting.");
      });
    }
  };
})();
function initializeProjectData() { return ScriptLaunchData.url(); }
function getProjectDataSheetLink() { return ScriptLaunchData.url(); }
`;
}

const LINK_START = "<!-- scriptlaunch:sheet:start -->";
const LINK_END = "<!-- scriptlaunch:sheet:end -->";
export function stripSheetLink(source: string) {
  return source.replace(/<!-- scriptlaunch:sheet:start -->[\s\S]*?<!-- scriptlaunch:sheet:end -->/g, "");
}

export function attachSheetStorage(app: GeneratedApp): GeneratedApp {
  const link = `${LINK_START}<sl-sheet-link></sl-sheet-link>
<script>(function(){
if(!window.customElements||customElements.get("sl-sheet-link"))return;
class SheetLink extends HTMLElement {
connectedCallback(){
if(this.shadowRoot)return;
var root=this.attachShadow({mode:"open"}),style=document.createElement("style");
style.textContent=':host{position:static!important;inset:auto!important;display:block!important;flex:0 0 auto;font:13px system-ui}a,button{font:inherit;display:inline-flex;align-items:center;min-height:44px;padding:8px 12px;border-radius:24px;background:white;color:#185444;border:1px solid #b9d3cb;text-decoration:none;box-sizing:border-box;cursor:pointer}a:focus-visible,button:focus-visible{outline:3px solid #e0a526}';
root.appendChild(style);
var control=document.createElement("button");control.type="button";control.textContent="Open Google Sheet";root.appendChild(control);
function load(){
if(!window.google||!google.script||!google.script.run){control.disabled=true;control.title="The sheet link is available after deployment and the owner’s one-time setup.";return}
control.disabled=true;
google.script.run.withSuccessHandler(function(url){
if(typeof url!=="string"||!/^https:\\/\\/docs\\.google\\.com\\/spreadsheets\\/d\\/[A-Za-z0-9_-]+(?:\\/|$)/.test(url)){failure();return}
var a=document.createElement("a");a.href=url;a.target="_blank";a.rel="noopener noreferrer";a.textContent="Open Google Sheet";a.title="New sheets allow anyone with the link to view, edit or delete data. You remain the owner; existing sheets keep their current sharing.";control.replaceWith(a);
}).withFailureHandler(failure).getProjectDataSheetLink();
}
function failure(){control.disabled=false;control.textContent="Sheet setup needed";control.title="The owner must open the Apps Script editor, run initializeProjectData once and approve Google permissions. Click to retry.";control.onclick=load}
control.onclick=load;load();(${MOVE_TO_PROJECT_TOOLBAR})(this);
}}
customElements.define("sl-sheet-link",SheetLink);
})();</script>${LINK_END}`;
  return {
    ...app,
    files: [
      ...app.files.filter(file => file.name !== "ScriptLaunchData").map(file => {
        if (file.name !== "Index" || file.type !== "HTML") return file;
        const source = stripSheetLink(file.source);
        return { ...file, source: /<\/body>/i.test(source) ? source.replace(/<\/body>/i, link + "\n</body>") : source + link };
      }),
      { name: "ScriptLaunchData", type: "SERVER_JS", source: sheetStorageSource(app.title) },
    ],
  };
}
