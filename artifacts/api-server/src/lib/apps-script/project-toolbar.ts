// Shared normal-flow toolbar reserves its own space above the app. Moving all
// three controls into one wrapping flex row avoids independent fixed offsets.
export const MOVE_TO_PROJECT_TOOLBAR = `function(control){
var bar=document.getElementById("sl-project-tools");
if(!bar){
bar=document.createElement("div");bar.id="sl-project-tools";
bar.setAttribute("role","toolbar");bar.setAttribute("aria-label","Project tools");
bar.style.cssText="display:flex!important;position:relative!important;inset:auto!important;flex:0 0 100%!important;flex-wrap:wrap!important;align-items:center!important;justify-content:flex-end!important;gap:8px!important;padding:12px!important;margin:0!important;width:100%!important;max-width:100%!important;box-sizing:border-box!important;min-height:68px!important;isolation:isolate;background:#f7faf9;color:#185444";
document.body.insertBefore(bar,document.body.firstChild);
}
if(control.parentElement!==bar)bar.appendChild(control);
control.style.setProperty("order",control.tagName==="SL-HELP-GUIDE"?"3":control.tagName==="SL-SHEET-LINK"?"2":"1","important");
}`;
