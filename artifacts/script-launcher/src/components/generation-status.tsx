import { useEffect, useState } from 'react';
import type { AppsScriptJob } from '@workspace/api-client-react';
import { Bell, BellRing, CheckCircle2, CircleAlert, Loader2, WifiOff, X } from 'lucide-react';

interface GenerationStatusProps {
  job: AppsScriptJob | null;
  connecting: boolean;
  connectionLost: boolean;
  notificationsEnabled: boolean;
  onEnableNotifications: () => void;
  onDismiss: () => void;
  onResume: () => void;
  canResume: boolean;
}

function formatElapsed(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m > 0 ? `${m}m ${String(r).padStart(2, '0')}s` : `${r}s`;
}

function useElapsed(startedAt: string | undefined, active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [active, startedAt]);
  if (!startedAt) return null;
  const start = new Date(startedAt).getTime();
  return Number.isNaN(start) ? null : now - start;
}

function humanStage(stage: string) {
  return stage.replace(/[_-]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

export function GenerationStatus({ job, connecting, connectionLost, notificationsEnabled, onEnableNotifications, onDismiss, onResume, canResume }: GenerationStatusProps) {
  const running = job?.state === 'running';
  const elapsed = useElapsed(job?.startedAt, !!running);

  if (!job && !connecting) return null;

  const isPrep = job?.kind === 'preparation';
  const noun = isPrep ? 'Requirements preparation' : 'Script generation';
  const finalElapsed = job?.finishedAt && job.startedAt ? new Date(job.finishedAt).getTime() - new Date(job.startedAt).getTime() : null;

  let tone = 'border-[#d9d3c3] bg-[#fbf9f3]';
  let iconWrap = 'bg-[#efe6d2] text-[#9a6b2a]';
  let icon = <Loader2 size={15} className="animate-spin" />;
  let title = 'Connecting to generation status';
  let body = 'Checking for an active job on your account.';

  if (job) {
    if (job.state === 'running') {
      title = `${noun} in progress`;
      body = job.message;
    } else if (job.state === 'completed') {
      tone = 'border-[#b9d0bf] bg-[#f0f7ee]';
      iconWrap = 'bg-[#d6ead8] text-[#2e5e43]';
      icon = <CheckCircle2 size={15} />;
      title = isPrep ? 'Prepared requirements ready' : 'Draft ready for review';
      body = isPrep
        ? 'Check the condensed brief below, then confirm to start generation.'
        : 'Nothing has been written to Google. Review the files below before approving.';
    } else {
      tone = 'border-[#e7c2b6] bg-[#fff3ec]';
      iconWrap = 'bg-[#f9e0d4] text-[#8b4e3d]';
      icon = <CircleAlert size={15} />;
      title = job.errorCode === 'generation_recoverable' ? 'Build paused — completed work saved' : `${noun} failed`;
      body = job.message;
    }
  }

  const resumable = job?.state === 'failed' && (job.errorCode === 'generation_recoverable' ||
    job.errorCode === 'operation_timeout' && !!job.preview?.files.length && !isPrep);
  return (
    <section data-testid="panel-generation-status" className={`rounded-[20px] border p-4 sm:p-5 ${tone}`}>
      {resumable && <button type="button" data-testid="button-resume-build" onClick={onResume} disabled={!canResume}
        className="mb-3 rounded-lg bg-[#315c45] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
        Resume saved build — keep completed files
      </button>}
      {resumable && <p className="mb-3 text-xs leading-5 text-[#62766c]">
        {job?.errorCode === 'operation_timeout'
          ? 'For this older build, keep the original brief and reference files selected. Recovery reuses completed modules and rebuilds the page shell.'
          : 'Recovery checkpoints are kept for 30 days in connected project storage. API keys do not need to be regenerated.'}
      </p>}
      <div className="flex items-start gap-3">
        <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${iconWrap}`} aria-hidden="true">{icon}</span>
        <div className="min-w-0 flex-1" role="status" aria-live="polite" aria-atomic="true">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <h2 className="font-[Manrope] text-[15px] font-bold tracking-[-.025em] text-[#18392f]">{title}</h2>
            {job && (
              <span className="rounded bg-[#18392f]/[.06] px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[.1em] text-[#56695f]">{humanStage(job.stage)}</span>
            )}
          </div>
          <p className="mt-1 text-[12px] leading-5 text-[#4d6359]">{body}</p>
          {job?.state === 'failed' && (job.errorCode || job.errorStatus) && (
            <p className="mt-1 font-mono text-[10px] text-[#9b6a5c]">{[job.errorCode, job.errorStatus].filter(Boolean).join(' · ')}</p>
          )}
        </div>
        {job && job.state !== 'running' && (
          <button type="button" data-testid="button-dismiss-generation-status" onClick={onDismiss} aria-label="Dismiss generation status" className="shrink-0 rounded-md p-1.5 text-[#5f7268] transition hover:bg-[#18392f]/[.06]">
            <X size={14} />
          </button>
        )}
      </div>

      {running && (
        <div className="mt-3 border-t border-[#18392f]/10 pt-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#62766c]">
            <span>Elapsed <span className="font-mono font-bold tabular-nums text-[#244237]">{elapsed != null ? formatElapsed(elapsed) : '--'}</span></span>
            <span className="relative h-1 min-w-[80px] flex-1 overflow-hidden rounded-full bg-[#18392f]/[.08]" aria-hidden="true">
              <span className="shimmer absolute inset-0" />
            </span>
          </div>
          <p className="mt-2 text-[11px] leading-5 text-[#6c7d72]">Long briefs can take several minutes. Keep this page open to receive a browser notification when it finishes.</p>
        </div>
      )}

      {(connecting || connectionLost) && (
        <p className="mt-3 flex items-center gap-1.5 rounded-lg bg-[#f6ecd9] px-3 py-2 text-[11px] text-[#7d5a24]">
          {connectionLost ? <WifiOff size={13} /> : <Loader2 size={13} className="animate-spin" />}
          {connectionLost ? 'Live status is temporarily unavailable. This does not mean generation failed. Reconnecting to saved status.' : 'Connecting to live status updates.'}
        </p>
      )}

      {running && (
        notificationsEnabled ? (
          <p className="mt-3 inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#397259]"><BellRing size={13} /> Browser notifications on</p>
        ) : (
          <button type="button" data-testid="button-enable-generation-notifications" onClick={onEnableNotifications} className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#dcd8ce] bg-white px-3 text-[11px] font-bold text-[#456654] transition hover:bg-[#f4f5ee]">
            <Bell size={13} /> Notify me when finished
          </button>
        )
      )}

      {job && !running && finalElapsed != null && finalElapsed > 0 && (
        <p className="mt-2 text-[10px] text-[#7b897e]">Took {formatElapsed(finalElapsed)}</p>
      )}
    </section>
  );
}
