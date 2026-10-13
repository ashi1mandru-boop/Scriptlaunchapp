export interface HelpGuideStep {
  title: string;
  instruction: string;
  imageDataUrl: string;
  imageAlt: string;
  caption?: string;
}

const MAX_STEPS = 12;
const MAX_IMAGE_CHARS = 1_500_000;
const IMAGE_RE = /^data:image\/(?:jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

function safeJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function clip(value: unknown, max: number): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}

const CSS = `
:host{all:initial;position:fixed!important;right:max(12px,env(safe-area-inset-right))!important;top:max(12px,env(safe-area-inset-top))!important;bottom:auto!important;z-index:2147483000!important;display:block!important;width:max-content!important;max-width:calc(100vw - 24px)!important;height:auto!important;margin:0!important;padding:0!important;border:0!important;background:transparent!important;font:15px/1.5 "Segoe UI",system-ui,sans-serif;color:#1f2a37}
*{box-sizing:border-box}
.bar{display:block}
.bar button{border-radius:999px;min-height:44px;padding:8px 18px;box-shadow:0 3px 12px #0003}
button{font:inherit;cursor:pointer;border-radius:8px;border:1px solid #1f6f5c;padding:7px 14px;min-height:40px;background:#fff;color:#14463a}
button.primary{background:#1f6f5c;color:#fff}
button:disabled{opacity:.45;cursor:not-allowed}
button:focus-visible{outline:3px solid #e0a526;outline-offset:2px}
.panel{padding:0 14px 14px;border-top:1px solid #cfe1da;background:#fff}
.panel[hidden]{display:none}
.popup{position:fixed;inset:0;margin:auto;width:calc(100% - 32px);max-width:980px;max-height:calc(100vh - 32px);max-height:calc(100dvh - 32px);padding:0;border:1px solid #b9d3cb;border-radius:14px;background:#fff;color:#1f2a37;box-shadow:0 24px 80px #0005;overflow:auto;overscroll-behavior:contain;font:inherit}
.popup::backdrop{background:rgba(12,29,24,.65)}
.popup-head{position:sticky;top:0;z-index:1;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 14px;background:#f1f6f4;border-radius:13px 13px 0 0}
.popup-head h2{margin:0;font-size:16px;color:#14463a;overflow-wrap:anywhere}
.popup-head button{flex-shrink:0}
ol.dots{display:flex;gap:6px;list-style:none;padding:0;margin:14px 0 6px;flex-wrap:wrap}
ol.dots li{width:28px;height:28px;border-radius:50%;display:grid;place-items:center;font-size:13px;border:2px solid #b9d3cb;color:#4a5b57;background:#fff}
ol.dots li.done{background:#d5e9e2}
ol.dots li.cur{background:#1f6f5c;border-color:#1f6f5c;color:#fff;font-weight:700}
.status{font-size:13px;color:#4a5b57;margin:0 0 8px}
.step{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.3fr);gap:16px;align-items:start}
.step h3{margin:0 0 6px;font-size:18px;color:#14463a}
.step h3:focus{outline:none}
.txt{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}
figure{margin:0}
img{display:block;width:100%;height:auto;border:1px solid #cfd8d5;border-radius:8px;background:#eef2f1}
figcaption{font-size:13px;color:#4a5b57;margin-top:4px}
.nav{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
.note{font-size:12px;color:#5b6a66;margin:12px 0 0}
.done-box{padding:14px 0}
@media(max-width:640px){.step{grid-template-columns:1fr}.nav button,.bar button{flex:1 1 auto}.popup{width:calc(100% - 20px);max-height:calc(100vh - 20px);max-height:calc(100dvh - 20px)}}
@media(prefers-reduced-motion:no-preference){.panel{animation:f .15s ease-out}@keyframes f{from{opacity:0}to{opacity:1}}}
`;

const SCRIPT = `(function(){
var data=JSON.parse(document.getElementById("sl-help-data").textContent);
if(!window.customElements||customElements.get("sl-help-guide"))return;
var D=data.steps,T=data.title;
function el(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e}
function Guide(){return Reflect.construct(HTMLElement,[],Guide)}
Guide.prototype=Object.create(HTMLElement.prototype);
Guide.prototype.constructor=Guide;
Object.setPrototypeOf(Guide,HTMLElement);
Guide.prototype.connectedCallback=function(){
if(this._r)return;this._r=1;
var root=this.attachShadow({mode:"open"}),self=this,i=0,open=false,fin=false,previousOverflow="";
var st=document.createElement("style");st.textContent=data.css;root.appendChild(st);
var wrap=el("section","banner");wrap.setAttribute("aria-label","Help guide");
var bar=el("div","bar");
var tog=el("button","primary","Help");tog.type="button";tog.setAttribute("aria-label","Show help");
tog.setAttribute("aria-expanded","false");tog.setAttribute("aria-controls","help-popup");tog.setAttribute("aria-haspopup","dialog");
bar.appendChild(tog);
var popup=el("dialog","popup");popup.id="help-popup";popup.setAttribute("aria-labelledby","popup-title");
var header=el("div","popup-head"),title=el("h2","","Help guide: "+T);title.id="popup-title";
var dismiss=el("button","","Close help");dismiss.type="button";dismiss.onclick=function(){setOpen(false,1)};
header.appendChild(title);header.appendChild(dismiss);
var panel=el("div","panel");panel.id="panel";panel.hidden=true;
popup.appendChild(header);popup.appendChild(panel);
wrap.appendChild(bar);root.appendChild(wrap);root.appendChild(popup);
popup.addEventListener("cancel",function(e){e.preventDefault();setOpen(false,1)});
popup.addEventListener("close",function(){if(open)setOpen(false,1)});
popup.addEventListener("click",function(e){if(e.target!==popup)return;var r=popup.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)setOpen(false,1)});
function render(focus){
panel.textContent="";
if(!D.length){panel.appendChild(el("p","txt","No help steps are available."));return}
var dots=el("ol","dots");dots.setAttribute("aria-label","Progress");
D.forEach(function(s,n){var li=el("li",fin||n<i?"done":n===i?"cur":"",String(n+1));
if(n===i&&!fin)li.setAttribute("aria-current","step");dots.appendChild(li)});
panel.appendChild(dots);
var live=el("p","status",fin?"Guide complete":"Step "+(i+1)+" of "+D.length);
live.setAttribute("role","status");panel.appendChild(live);
var h,nav=el("div","nav");
if(fin){
var box=el("div","done-box");h=el("h3","","You have finished the guide");h.tabIndex=-1;
box.appendChild(h);box.appendChild(el("p","txt","You can reopen this guide any time with the Help button."));
panel.appendChild(box);
var rs=el("button","","Restart guide");rs.type="button";rs.onclick=function(){i=0;fin=false;render(1)};
var cl=el("button","primary","Return to app");cl.type="button";cl.onclick=function(){setOpen(false,1)};
nav.appendChild(rs);nav.appendChild(cl);
}else{
var s=D[i],g=el("div","step"),tx=el("div"),fg=el("figure");
h=el("h3","",s.title);h.tabIndex=-1;tx.appendChild(h);tx.appendChild(el("p","txt",s.instruction));
var im=document.createElement("img");im.alt=s.imageAlt;im.src=s.imageDataUrl;fg.appendChild(im);
if(s.caption)fg.appendChild(el("figcaption","",s.caption));
g.appendChild(tx);g.appendChild(fg);panel.appendChild(g);
var b=el("button","","Back");b.type="button";b.disabled=i===0;b.onclick=function(){i--;render(1)};
var last=i===D.length-1,nx=el("button","primary",last?"Finish":"Next");nx.type="button";
nx.onclick=function(){if(last)fin=true;else i++;render(1)};
nav.appendChild(b);nav.appendChild(nx);
}
panel.appendChild(nav);
panel.appendChild(el("p","note","Screenshots are safe local preview captures and show no live Google data. This guide never starts Google sign-in or runs app actions. Follow the first step for this app's access and setup requirements."));
if(focus&&h)h.focus();
}
function setOpen(v,f){
if(v===open)return;
open=v;panel.hidden=!v;tog.setAttribute("aria-label",fin?"Reopen help":"Show help");tog.setAttribute("aria-expanded",String(v));
if(v){
render(0);previousOverflow=document.documentElement.style.overflow;document.documentElement.style.overflow="hidden";
popup.showModal();var heading=panel.querySelector("h3");if(heading)heading.focus();
}else{
if(popup.open)popup.close();document.documentElement.style.overflow=previousOverflow;if(f)tog.focus();
}}
this._close=function(){setOpen(false,0)};
tog.onclick=function(){setOpen(!open,0)};
root.addEventListener("keydown",function(e){
if(e.key==="Escape"&&open){e.preventDefault();setOpen(false,1);return}
if(e.key==="Tab"&&open){
var buttons=popup.querySelectorAll("button:not([disabled])"),first=buttons[0],last=buttons[buttons.length-1],active=root.activeElement;
if(e.shiftKey&&(active===first||active&&active.tagName==="H3")){e.preventDefault();last.focus()}
else if(!e.shiftKey&&active===last){e.preventDefault();first.focus()}
return;
}
if(!open||fin)return;
var t=e.target;if(t&&t.tagName==="BUTTON"&&e.key!=="ArrowLeft"&&e.key!=="ArrowRight")return;
if(e.key==="ArrowRight"&&i<D.length-1){i++;render(1)}
else if(e.key==="ArrowLeft"&&i>0){i--;render(1)}
});
};
Guide.prototype.disconnectedCallback=function(){if(this._close)this._close()};
customElements.define("sl-help-guide",Guide);
})();`;

export function renderHelpGuide(appTitle: string, steps: HelpGuideStep[]): string {
  if (!Array.isArray(steps) || !steps.length || steps.length > MAX_STEPS ||
      steps.some((s) => !s || typeof s.imageDataUrl !== "string" || s.imageDataUrl.length > MAX_IMAGE_CHARS || !IMAGE_RE.test(s.imageDataUrl))) {
    throw new Error("Every help step must have a valid captured screenshot.");
  }
  const clean = (Array.isArray(steps) ? steps : [])
    .slice(0, MAX_STEPS)
    .filter((s) => s && typeof s.imageDataUrl === "string" && s.imageDataUrl.length <= MAX_IMAGE_CHARS && IMAGE_RE.test(s.imageDataUrl))
    .map((s) => ({
      title: clip(s.title, 120),
      instruction: clip(s.instruction, 1500),
      imageDataUrl: s.imageDataUrl,
      imageAlt: clip(s.imageAlt, 300),
      ...(s.caption ? { caption: clip(s.caption, 300) } : {}),
    }));
  const title = clip(appTitle, 80);
  const payload = safeJson({ title, steps: clean, css: CSS });
  return `<sl-help-guide data-app="${escapeHtml(title)}"></sl-help-guide>
<script type="application/json" id="sl-help-data">${payload}</script>
<script>${SCRIPT.replace(/<\/script/gi, "<\\/script")}</script>
`;
}
