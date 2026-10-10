import type { AppsScriptSource } from '@workspace/api-client-react';

export const PREVIEW_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data:',
  'font-src data:',
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'none'",
].join('; ');

const NOTICE = 'Preview only. Google-backed actions run after deployment.';

/* Runs before any generated script. Failure-only: never fabricates success. */
const BRIDGE = `(function(){
  var NOTICE = ${JSON.stringify(NOTICE)};
  function makeRunner(success, failure, userObject){
    var target = {
      withSuccessHandler: function(fn){ return makeRunner(fn, failure, userObject); },
      withFailureHandler: function(fn){ return makeRunner(success, fn, userObject); },
      withUserObject: function(obj){ return makeRunner(success, failure, obj); }
    };
    return new Proxy(target, { get: function(t, prop){
      if (prop in t) return t[prop];
      if (typeof prop !== 'string') return undefined;
      return function(){
        var err = new Error(NOTICE + ' (' + prop + ')');
        setTimeout(function(){ if (typeof failure === 'function') { try { failure(err, userObject); } catch (e) { console.error(e); } } else { console.warn(err.message); } }, 0);
      };
    }});
  }
  window.google = { script: {
    run: makeRunner(null, null, undefined),
    host: { close: function(){}, setHeight: function(){}, setWidth: function(){}, editor: { focus: function(){} }, origin: '' },
    url: { getLocation: function(cb){ if (typeof cb === 'function') setTimeout(function(){ cb({ hash: '', parameter: {}, parameters: {} }); }, 0); } },
    history: { push: function(){}, replace: function(){}, setChangeHandler: function(){} }
  }};
  document.addEventListener('click', function(ev){
    var el = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
    if (!el) return;
    var href = el.getAttribute('href') || '';
    if (href.charAt(0) === '#' && !el.target) return;
    ev.preventDefault();
    showNotice('Links do not open from the preview. Use the deployed app link instead.');
  }, true);
  function showNotice(text){
    var bar = document.getElementById('__sl_preview_notice');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = '__sl_preview_notice';
      bar.setAttribute('role', 'status');
      bar.style.cssText = 'position:fixed;left:8px;right:8px;bottom:8px;z-index:2147483647;padding:8px 12px;border-radius:10px;background:#18392f;color:#f8f2e6;font:600 12px/1.4 system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.25);';
      (document.body || document.documentElement).appendChild(bar);
    }
    bar.textContent = text;
  }
  document.addEventListener('DOMContentLoaded', function(){ showNotice(NOTICE); });
})();`;

function findHtml(files: AppsScriptSource[], name: string) {
  const clean = name.replace(/\.html$/i, '');
  return files.find((f) => f.type === 'HTML' && f.name.replace(/\.html$/i, '') === clean);
}

function resolveIncludes(source: string, files: AppsScriptSource[], depth: number): string {
  if (depth > 4) return source;
  return source.replace(
    /<\?!?=\s*(?:include|HtmlService\.createHtmlOutputFromFile)\(\s*['"]([\w\-./ ]{1,61})['"]\s*\)(?:\.getContent\(\))?\s*;?\s*\?>/g,
    (match, name: string) => {
      const file = findHtml(files, name);
      return file ? resolveIncludes(file.source, files, depth + 1) : match;
    },
  );
}

export function pickEntryFile(files: AppsScriptSource[]) {
  const html = files.filter((f) => f.type === 'HTML');
  return html.find((f) => /^index$/i.test(f.name.replace(/\.html$/i, ''))) ?? html[0] ?? null;
}

export function buildPreviewDoc(files: AppsScriptSource[]): { doc: string; removedScriptlets: number } | null {
  const entry = pickEntryFile(files);
  if (!entry) return null;
  let body = resolveIncludes(entry.source, files, 0);
  let removedScriptlets = 0;
  body = body.replace(/<\?[\s\S]*?\?>/g, () => { removedScriptlets += 1; return ''; });
  body = body.replace(/<meta[^>]+http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/gi, '');
  body = body.replace(/<base\b[^>]*>/gi, '');
  const head = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}"><script>${BRIDGE.replace(/<\/script/gi, '<\\/script')}</script>`;
  return { doc: head + body, removedScriptlets };
}
