import type { ProjectAnalytics } from '@workspace/api-client-react';
import { CircleAlert, RefreshCw } from 'lucide-react';

// A user-selected progress target, not a creation restriction or provider quota.
const DAILY_PROJECT_TARGET = 50;

export interface DailyProjectProgressProps {
  date: string;
  timeZone: string;
  connected: boolean;
  data: ProjectAnalytics | undefined;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}

export function DailyProjectProgress({ date, timeZone, connected, data, loading, error, onRetry }: DailyProjectProgressProps) {
  const currentData = data?.startDate === date && data.endDate === date && data.timeZone === timeZone ? data : undefined;
  const created = currentData?.totalCreations ?? 0;
  const remaining = Math.max(0, DAILY_PROJECT_TARGET - created);

  return (
    <div data-testid="analytics-today" className="mb-4 rounded-xl border border-[#cddbcc] bg-[#f0f5ec] px-3.5 py-3">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <h3 className="text-[12px] font-bold text-[#334e42]">Today’s progress</h3>
        <span className="text-[10px] font-semibold text-[#62766c]">Daily target: {DAILY_PROJECT_TARGET}</span>
      </div>
      <p className="mt-1 break-words text-[10px] text-[#708074]">{date} · {timeZone}</p>
      {!connected ? (
        <p className="mt-2 text-[11px] leading-5 text-[#6c7d72]">Connect Google to see today’s created and remaining counts.</p>
      ) : loading ? (
        <div data-testid="analytics-today-loading" role="status" aria-label="Loading today's progress" className="mt-3 shimmer h-[76px] rounded-lg" />
      ) : error ? (
        <div role="alert" data-testid="analytics-today-error" className="mt-2 flex items-center gap-2 text-[11px] text-[#8b4e3d]">
          <CircleAlert size={14} className="shrink-0" /><span className="min-w-0 flex-1">{error}</span>
          <button type="button" data-testid="button-retry-today" onClick={onRetry} className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#d9b7ab] px-2 py-1 font-semibold hover:bg-[#f9e8df]"><RefreshCw size={12} /> Retry</button>
        </div>
      ) : currentData ? (
        <>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[.08em] text-[#708074]">Created today</p>
              <p data-testid="analytics-today-created" className="mt-1 font-[Manrope] text-[26px] font-extrabold leading-none text-[#245c4b]">{created.toLocaleString()}</p>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[.08em] text-[#708074]">Remaining today</p>
              <p data-testid="analytics-today-remaining" className="mt-1 font-[Manrope] text-[26px] font-extrabold leading-none text-[#456654]">{remaining.toLocaleString()}</p>
            </div>
          </div>
          <p data-testid="analytics-daily-progress" className="mt-3 text-[11px] font-semibold text-[#365344]">{created.toLocaleString()} of {DAILY_PROJECT_TARGET} projects created today</p>
          <div role="progressbar" aria-label="Daily project target" aria-valuemin={0} aria-valuemax={DAILY_PROJECT_TARGET}
            aria-valuenow={Math.min(DAILY_PROJECT_TARGET, created)} aria-valuetext={`${created} projects created, ${remaining} remaining toward the daily target`}
            className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[#dce5d7]">
            <div className="h-full rounded-full bg-[#44856d]" style={{ width: `${Math.min(100, created / DAILY_PROJECT_TARGET * 100)}%` }} />
          </div>
          {created >= DAILY_PROJECT_TARGET && <p className="mt-2 text-[11px] font-semibold text-[#397259]">Daily target reached. You can still create more projects.</p>}
        </>
      ) : null}
      <p className="mt-2 text-[10px] leading-4 text-[#708074]">Progress only, not a creation limit. Remaining means unused daily target, not queued projects.</p>
    </div>
  );
}
