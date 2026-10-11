import type { CaptureStep } from "../../src/lib/apps-script/capture-help";
import { PRIVATE_MANIFEST, type GeneratedApp } from "../../src/lib/apps-script/generate";

export function helpFixture(source: string): GeneratedApp {
  return {
    title: "Local help verification",
    files: [
      { name: "Code", type: "SERVER_JS", source: 'function doGet(){return HtmlService.createHtmlOutputFromFile("Index");}' },
      { name: "Index", type: "HTML", source },
      { name: "appsscript", type: "JSON", source: JSON.stringify(PRIVATE_MANIFEST) },
    ],
  };
}

export const multiTabApp = helpFixture(`<!doctype html><html><body>
<h1>Project manager</h1><button id="details-tab">Details</button><button id="records-tab">Records</button>
<section id="details"><label>Project <input id="project"></label><button id="add">Add project</button></section>
<section id="records" hidden><p id="empty">No projects yet.</p><p id="row" hidden></p>
<button id="edit" hidden>Edit project</button><button id="delete" hidden>Delete project</button></section>
<dialog id="edit-modal"><label>Project name <input id="edited-name"></label><button id="save">Save changes</button></dialog>
<dialog id="delete-modal"><p>Delete this project?</p><button id="confirm">Confirm delete</button></dialog>
<script>
var current='', $=id=>document.getElementById(id);
if(localStorage.length||sessionStorage.length)throw new Error('State leaked between steps');
$('details-tab').onclick=()=>{$('details').hidden=false;$('records').hidden=true};
$('records-tab').onclick=()=>{$('details').hidden=true;setTimeout(()=>$('records').hidden=false,80)};
$('add').onclick=()=>{current=$('project').value;localStorage.setItem('project',current);sessionStorage.setItem('draft',current);
  $('empty').hidden=true;$('row').hidden=false;$('row').textContent=current;$('edit').hidden=false;$('delete').hidden=false};
$('edit').onclick=()=>{$('edited-name').value=current;$('edit-modal').showModal()};
$('save').onclick=()=>{current=$('edited-name').value;$('row').textContent=current;$('edit-modal').close()};
$('delete').onclick=()=>$('delete-modal').showModal();
$('confirm').onclick=()=>{current='';$('row').hidden=true;$('empty').hidden=false;$('delete-modal').close()};
</script></body></html>`);

const createRecord: NonNullable<CaptureStep["previewActions"]> = [
  { kind: "fill", selector: "#project", value: "Example project" },
  { kind: "click", selector: "#add" },
  { kind: "click", selector: "#records-tab" },
];
export const multiTabSteps: CaptureStep[] = [
  { title: "Add project", instruction: "Enter a name and choose Add project.", targetSelector: "#details" },
  { title: "Review projects", instruction: "Open Records. New projects appear here.", targetSelector: "#records", revealSelector: "#records-tab" },
  { title: "Edit project", instruction: "Choose Edit, change the name, and save.", targetSelector: "#edit-modal",
    previewActions: [...createRecord, { kind: "click", selector: "#edit" }, { kind: "fill", selector: "#edited-name", value: "Updated example" }] },
  { title: "Delete project", instruction: "Choose Delete and review the confirmation before confirming.", targetSelector: "#delete-modal",
    previewActions: [...createRecord, { kind: "click", selector: "#delete" }] },
  { title: "Save changes", instruction: "Save the edited name to return to Records.", targetSelector: "#records",
    previewActions: [...createRecord, { kind: "click", selector: "#edit" }, { kind: "fill", selector: "#edited-name", value: "Saved example" }, { kind: "click", selector: "#save" }] },
];

export const googleApp = helpFixture(`<!doctype html><html><body>
<h1>Spreadsheet records</h1><section id="form"><label>Name <input id="name"></label><button id="save">Save to Google</button></section>
<section id="records"><p id="empty">No live records loaded. Connect Google after deployment.</p><p id="error" role="alert" hidden></p></section>
<script>
var $=id=>document.getElementById(id);
function success(){document.body.dataset.fabricated='yes';$('empty').textContent='Successfully loaded live Google records'}
function failure(error){$('error').hidden=false;$('error').textContent=error.message}
google.script.run.withSuccessHandler(success).withFailureHandler(failure).withUserObject({}).loadRecords();
$('save').onclick=()=>google.script.run.withFailureHandler(failure).withSuccessHandler(success).saveRecord($('name').value);
</script></body></html>`);

export const googleSteps: CaptureStep[] = [
  { title: "Enter a record", instruction: "Enter a name. Saving requires Google authorization after deployment.", targetSelector: "#form" },
  { title: "Review Google connection", instruction: "No live records appear in the preview. If loading fails, review the error and check permissions.", targetSelector: "#records" },
];
