import { useMemo, useState } from 'react';
import type { AppsScriptSource } from '@workspace/api-client-react';
import { ArrowUpRight, CircleAlert, Eye, Monitor, RefreshCw, Smartphone } from 'lucide-react';
import { buildPreviewDoc } from '@/lib/preview-doc';

interface AppPreviewProps {
  files: AppsScriptSource[] | null;
  label: string;
  loading: boolean;
  deployedUrl?: string;
}

export function AppPreview({ files, label, loading, deployedUrl }: AppPreviewProps) {
  const [width, setWidth] = useState<'desktop' | 'mobile'>('desktop');
  const [nonce, setNonce] = useState(0);
  const built = useMemo(() => (files ? buildPreviewDoc(files) : null), [files]);

  return (
    <section data-testid="panel-app-preview" className="flex h-full min-h-[520px] flex-col overflow-hidden rounded-[22px] border border-[#ded9ce] bg-[#ebe7dc] shadow-[0_16px_60px_-38px_rgba(30,62,48,.32)]">
      <div className="flex flex-wrap items-center gap-2 border-b border-[#ddd8cc] bg-[#f3efe5] px-4 py-2.5">
        <div className="flex gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-[#df785b]" /><span className="h-2.5 w-2.5 rounded-full bg-[#d5ba7b]" /><span className="h-2.5 w-2.5 rounded-full bg-[#7ca88c]" /></div>
        <div data-testid="text-preview-label" className="ml-2 min-w-0 flex-1 truncate rounded-md bg-[#fbf8f1] px-3 py-1 font-mono text-[10px] text-[#6d7f74]">{label}</div>
        <div className="flex rounded-lg border border-[#dcd7cb] bg-[#fbf8f1] p-0.5">
          <button type="button" data-testid="button-preview-desktop" aria-pressed={width === 'desktop'} onClick={() => setWidth('desktop')} className={`grid h-7 w-8 place-items-center rounded-md ${width === 'desktop' ? 'bg-[#245c4b] text-[#f8f2e6]' : 'text-[#6d7f74]'}`} aria-label="Desktop width"><Monitor size={14} /></button>
          <button type="button" data-testid="button-preview-mobile" aria-pressed={width === 'mobile'} onClick={() => setWidth('mobile')} className={`grid h-7 w-8 place-items-center rounded-md ${width === 'mobile' ? 'bg-[#245c4b] text-[#f8f2e6]' : 'text-[#6d7f74]'}`} aria-label="Mobile width"><Smartphone size={14} /></button>
        </div>
        <button type="button" data-testid="button-preview-refresh" disabled={!built} onClick={() => setNonce((n) => n + 1)} aria-label="Refresh preview" className="grid h-8 w-8 place-items-center rounded-lg border border-[#dcd7cb] bg-[#fbf8f1] text-[#557062] hover:bg-white disabled:opacity-40"><RefreshCw size={14} /></button>
        {deployedUrl && <a data-testid="link-preview-deployed" href={deployedUrl} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#245c4b] px-2.5 text-[11px] font-bold text-[#fffaf1] hover:bg-[#194b3c]">Live app <ArrowUpRight size={13} /></a>}
      </div>

      <div className="relative flex flex-1 justify-center overflow-auto p-3 sm:p-4">
        {loading ? (
          <div className="w-full space-y-3 rounded-xl bg-[#fbf8f1] p-6" aria-label="Loading preview">
            <div className="shimmer h-5 w-1/3 rounded" /><div className="shimmer h-3 w-2/3 rounded" /><div className="shimmer h-40 w-full rounded-lg" /><div className="shimmer h-3 w-1/2 rounded" />
          </div>
        ) : !files ? (
          <div data-testid="status-preview-empty" className="m-auto max-w-[320px] text-center">
            <span className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-2xl border border-dashed border-[#b9b5a6] text-[#7f8f84]"><Eye size={20} /></span>
            <p className="font-[Manrope] text-[16px] font-bold tracking-[-.03em] text-[#2b4a3d]">Your app appears here</p>
            <p className="mt-1.5 text-[12px] leading-5 text-[#748479]">Pick a saved project on the left, or describe a new tool and generate it. The preview runs in an isolated sandbox with no access to Google.</p>
          </div>
        ) : !built ? (
          <div role="status" className="m-auto flex max-w-[320px] items-start gap-2 text-[12px] leading-5 text-[#7a5446]"><CircleAlert size={15} className="mt-0.5 shrink-0" />This version has no HTML page to preview.</div>
        ) : (
          <div className={`flex h-full w-full flex-col transition-[max-width] duration-300 ${width === 'mobile' ? 'max-w-[390px]' : 'max-w-full'}`}>
            <iframe
              key={nonce}
              data-testid="iframe-app-preview"
              title="Sandboxed app preview"
              sandbox="allow-scripts"
              referrerPolicy="no-referrer"
              srcDoc={built.doc}
              className="min-h-[460px] w-full flex-1 rounded-xl border border-[#d6d1c4] bg-[#fdfbf6]"
            />
            <p data-testid="text-preview-notice" className="mt-2 text-[10px] leading-4 text-[#6f7f74]">
              Preview only, Google-backed actions run after deployment. Server calls fail safely here{built.removedScriptlets > 0 ? `; ${built.removedScriptlets} server template tag${built.removedScriptlets === 1 ? ' was' : 's were'} removed` : ''}.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
