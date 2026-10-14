import { useState } from 'react';
import type { AppsScriptDeployment } from '@workspace/api-client-react';
import { ArrowUpRight, CheckCircle2, Plus, TriangleAlert } from 'lucide-react';

export function DeploymentCard({ deployment, onNewBuild }: { deployment: AppsScriptDeployment; onNewBuild: () => void }) {
  const [copied, setCopied] = useState(false);
  const storageWarning = (deployment as AppsScriptDeployment & { storageWarning?: string }).storageWarning;
  async function copy() {
    try { await navigator.clipboard.writeText(deployment.webAppUrl); setCopied(true); window.setTimeout(() => setCopied(false), 1800); } catch { setCopied(false); }
  }
  return (
    <section data-testid="deployment-result" className="rise-in overflow-hidden rounded-[20px] border border-[#b9d0bf] bg-[#f5faf1]">
      <div className="flex items-center gap-3 border-b border-[#dce8d9] bg-[#e8f2e6] px-5 py-3.5">
        <span className="grid h-9 w-9 place-items-center rounded-xl bg-[#d6ead8] text-[#377250]"><CheckCircle2 size={19} /></span>
        <div className="min-w-0 flex-1"><p className="text-[13px] font-bold text-[#2e5e43]">Your app is live</p><p className="truncate text-[10px] text-[#6f8b75]">{deployment.title} · still connected so you can keep managing it</p></div>
      </div>
      {storageWarning && (
        <div role="alert" data-testid="status-storage-warning" className="flex items-start gap-2.5 border-b border-[#e5d0a8] bg-[#fbf2dc] px-5 py-3 text-[11px] leading-5 text-[#6f5b33]">
          <TriangleAlert size={15} className="mt-0.5 shrink-0 text-[#a77b2f]" />
          <span><strong className="font-bold">Deployed to Google, but project history was not updated.</strong> {storageWarning} Keep the link below; it may not appear in your saved projects.</span>
        </div>
      )}
      <div className="p-5">
        {deployment.publicDemo && (
          <div data-testid="public-demo-setup" className="mb-4 rounded-xl border border-[#e5d0a8] bg-[#fbf2dc] p-3 text-[11px] leading-5 text-[#6f5b33]">
            <strong>One-time owner setup before sharing</strong>
            <p>Open Apps Script below, select <code>initializeProjectData</code>, click Run, and approve Google permissions. This creates the data sheet with the sharing permissions shown in your approved source. New generated sheets default to Anyone with the link → Editor; you remain Owner. Existing sheets keep their current sharing. Visitors then use the app without Google sign-in. The app’s Open Google Sheet button links to the stored data.</p>
            <p>Anyone with a new sheet’s link can view, edit or delete its contents. Do not use sensitive data. Workspace policies may restrict anonymous access or public sheet sharing.</p>
          </div>
        )}
        <a data-testid="link-deployed-app" href={deployment.webAppUrl} target="_blank" rel="noreferrer" className="flex min-h-[44px] items-center justify-between gap-2 rounded-xl bg-[#245c4b] px-4 py-3 text-[12px] font-bold text-[#fffaf1] transition hover:bg-[#194b3c]">Open your app <ArrowUpRight size={16} className="shrink-0" /></a>
        <p className="mt-2 break-all font-mono text-[9px] leading-4 text-[#738a78]">{deployment.webAppUrl}</p>
        <div className="mt-3 flex gap-2">
          <button type="button" data-testid="button-copy-deployed-link" onClick={copy} className="flex-1 rounded-lg border border-[#d4e1d2] bg-[#fbfdf8] py-2.5 text-[11px] font-semibold text-[#4b6b54] hover:bg-[#e9f2e6]">{copied ? 'Link copied' : 'Copy app link'}</button>
          <a data-testid="link-script-editor" href={deployment.editorUrl} target="_blank" rel="noreferrer" className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#d4e1d2] text-[11px] font-semibold text-[#66826d] hover:bg-[#e9f2e6]">Apps Script editor <ArrowUpRight size={12} /></a>
        </div>
      </div>
      <button type="button" data-testid="button-new-build" onClick={onNewBuild} className="flex w-full items-center justify-center gap-2 border-t border-[#dce8d9] py-3 text-[11px] font-semibold text-[#718876] hover:bg-[#ecf4e9]"><Plus size={13} /> Start another project</button>
    </section>
  );
}
