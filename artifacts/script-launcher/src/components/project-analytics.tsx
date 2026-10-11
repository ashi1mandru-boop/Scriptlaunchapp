import type { ProjectAnalytics } from '@workspace/api-client-react';
import { BarChart3, CalendarDays, CircleAlert, LockKeyhole, RefreshCw } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { DailyProjectProgress, type DailyProjectProgressProps } from './daily-project-progress';

interface ProjectAnalyticsPanelProps {
  startDate: string;
  endDate: string;
  timeZone: string;
  onStartDateChange: (value: string) => void;
  onEndDateChange: (value: string) => void;
  connected: boolean;
  data: ProjectAnalytics | undefined;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  validationError: string | null;
  todayProgress: DailyProjectProgressProps;
}

// Parse YYYY-MM-DD as a calendar date without timezone shifting (UTC noon, formatted in UTC).
function parts(value: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return m ? new Date(`${value}T12:00:00.000Z`) : null;
}
function fmt(value: string, opts: Intl.DateTimeFormatOptions) {
  const d = parts(value);
  return d ? d.toLocaleDateString(undefined, { ...opts, timeZone: 'UTC' }) : value;
}
const fullDate = (v: string) => fmt(v, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
const shortDate = (v: string) => fmt(v, { month: 'short', day: 'numeric' });
const rangeDate = (v: string) => fmt(v, { year: 'numeric', month: 'short', day: 'numeric' });

function fillDays(data: ProjectAnalytics) {
  const map = new Map(data.daily.map((d) => [d.date, Math.max(0, Math.round(d.count))]));
  const start = parts(data.startDate);
  const end = parts(data.endDate);
  if (!start || !end || start > end) return data.daily.map((d) => ({ date: d.date, count: Math.max(0, Math.round(d.count)) }));
  const out: { date: string; count: number }[] = [];
  for (let t = start.getTime(); t <= end.getTime() && out.length < 3660; t += 86400000) {
    const key = new Date(t).toISOString().slice(0, 10);
    out.push({ date: key, count: map.get(key) ?? 0 });
  }
  return out;
}

function ChartTip({ active, payload }: { active?: boolean; payload?: Array<{ payload: { date: string; count: number } }> }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="rounded-lg border border-[#dcd8ce] bg-[#fffdf8] px-3 py-2 text-[11px] shadow-[0_8px_24px_-14px_rgba(30,62,48,.4)]">
      <p className="font-semibold text-[#334e42]">{fullDate(p.date)}</p>
      <p className="mt-0.5 font-mono text-[#397259]">{p.count} {p.count === 1 ? 'project created' : 'projects created'}</p>
    </div>
  );
}

export function ProjectAnalyticsPanel(props: ProjectAnalyticsPanelProps) {
  const { startDate, endDate, timeZone, connected, data, loading, error, validationError } = props;
  const days = data && !loading && !error && !validationError ? fillDays(data) : null;
  const max = days ? Math.max(0, ...days.map((d) => d.count)) : 0;
  const yMax = Math.max(1, max);
  const yTicks = yMax <= 5 ? Array.from({ length: yMax + 1 }, (_, i) => i) : undefined;
  const interval = days ? Math.max(0, Math.ceil(days.length / 6) - 1) : 0;
  const inputCls = 'h-10 w-full min-w-0 rounded-lg border border-[#dcd8ce] bg-[#fffdf8] px-3 text-[13px] font-semibold text-[#244237] outline-none focus:border-[#4a8a70] focus:ring-4 focus:ring-[#4a8a70]/10 disabled:opacity-60';

  return (
    <section data-testid="panel-project-analytics" className="min-w-0 rounded-[20px] border border-[#ded9ce] bg-[#fbf9f3] p-4 sm:p-5">
      <div className="mb-3 flex items-center gap-2.5">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#f7e7dd] text-[#b96248]"><BarChart3 size={15} /></span>
        <div className="min-w-0">
          <h2 className="font-[Manrope] text-[15px] font-bold tracking-[-.025em]">Project creations</h2>
          <p className="text-[11px] text-[#88958d]">Each new saved project counts once. New versions are updates, not creations.</p>
        </div>
      </div>

      <DailyProjectProgress {...props.todayProgress} />

      <div className="grid grid-cols-1 gap-2.5 min-[380px]:grid-cols-2">
        <div className="min-w-0">
          <label htmlFor="analytics-from-date" className="mb-1 block text-[11px] font-bold text-[#334e42]">From Date</label>
          <input id="analytics-from-date" type="date" data-testid="analytics-from-date" value={startDate} max={endDate || undefined} onChange={(e) => props.onStartDateChange(e.target.value)} className={inputCls} />
        </div>
        <div className="min-w-0">
          <label htmlFor="analytics-to-date" className="mb-1 block text-[11px] font-bold text-[#334e42]">To Date</label>
          <input id="analytics-to-date" type="date" data-testid="analytics-to-date" value={endDate} min={startDate || undefined} onChange={(e) => props.onEndDateChange(e.target.value)} className={inputCls} />
        </div>
      </div>
      <p className="mt-2 flex items-center gap-1.5 text-[10px] text-[#7b897e]"><CalendarDays size={11} className="shrink-0" /><span className="min-w-0 break-words">Calendar days in {timeZone}, both dates inclusive.</span></p>

      <div className="mt-4">
        {!connected ? (
          <p data-testid="analytics-locked" className="flex items-center gap-2 rounded-lg bg-[#f1f1e9] px-3 py-2.5 text-[11px] leading-5 text-[#6c7d72]"><LockKeyhole size={13} className="shrink-0" />Connect Google above to see creation activity for the projects you own.</p>
        ) : validationError ? (
          <p role="alert" data-testid="analytics-error" className="flex items-start gap-2 rounded-lg border border-[#e5d0a8] bg-[#fbf2dc] px-3 py-2.5 text-[11px] leading-5 text-[#6f5b33]"><CircleAlert size={14} className="mt-0.5 shrink-0" />{validationError}</p>
        ) : loading ? (
          <div data-testid="analytics-loading" aria-label="Loading project analytics" className="space-y-2.5">
            <div className="grid grid-cols-2 gap-2.5"><div className="shimmer h-[68px] rounded-xl" /><div className="shimmer h-[68px] rounded-xl" /></div>
            <div className="shimmer h-[200px] rounded-xl" />
          </div>
        ) : error ? (
          <div role="alert" data-testid="analytics-error" className="flex items-center gap-2 rounded-lg border border-[#e7c2b6] bg-[#fff3ec] px-3 py-2 text-[11px] text-[#8b4e3d]">
            <CircleAlert size={14} className="shrink-0" /><span className="min-w-0 flex-1">{error}</span>
            <button type="button" data-testid="button-retry-analytics" onClick={props.onRetry} className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#d9b7ab] px-2 py-1 font-semibold hover:bg-[#f9e8df]"><RefreshCw size={12} /> Retry</button>
          </div>
        ) : data && days ? (
          <>
            <p className="mb-2.5 text-[11px] text-[#62766c]">{rangeDate(data.startDate)} to {rangeDate(data.endDate)} · <span className="break-all">{data.timeZone}</span></p>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="min-w-0 rounded-xl border border-[#e6e1d6] bg-[#fffdf8] px-3.5 py-3">
                <p className="text-[10px] font-bold uppercase tracking-[.12em] text-[#708074]">Projects created</p>
                <p data-testid="analytics-total" className="mt-1 font-[Manrope] text-[26px] font-extrabold leading-none tracking-[-.04em] text-[#245c4b]">{data.totalCreations.toLocaleString()}</p>
              </div>
              <div className="min-w-0 rounded-xl border border-[#e6e1d6] bg-[#fffdf8] px-3.5 py-3">
                <p className="text-[10px] font-bold uppercase tracking-[.12em] text-[#708074]">Days in range</p>
                <p className="mt-1 font-[Manrope] text-[26px] font-extrabold leading-none tracking-[-.04em] text-[#456654]">{days.length.toLocaleString()}</p>
              </div>
            </div>

            <div data-testid="analytics-chart" className="mt-3 h-[210px] w-full min-w-0 rounded-xl border border-[#e6e1d6] bg-[#fffdf8] px-1 pb-1 pt-3" role="img" aria-label={`Daily project creations, ${data.totalCreations} total across ${days.length} days`}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={days} margin={{ top: 4, right: 10, bottom: 0, left: -18 }}>
                  <CartesianGrid vertical={false} stroke="#ece7dc" />
                  <XAxis dataKey="date" tickFormatter={shortDate} interval={interval} tick={{ fontSize: 10, fill: '#7b897e' }} tickLine={false} axisLine={{ stroke: '#dcd8ce' }} minTickGap={8} />
                  <YAxis allowDecimals={false} domain={[0, yMax]} ticks={yTicks} tick={{ fontSize: 10, fill: '#7b897e' }} tickLine={false} axisLine={false} width={42} />
                  <Tooltip content={<ChartTip />} cursor={{ fill: '#245c4b', fillOpacity: 0.06 }} />
                  <Bar dataKey="count" fill="#df785b" radius={[3, 3, 0, 0]} maxBarSize={28} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>

            {data.totalCreations === 0 && (
              <p className="mt-2.5 rounded-lg bg-[#f1f1e9] px-3 py-2.5 text-[11px] leading-5 text-[#6c7d72]">No new projects were saved in this range. Updates to existing projects do not appear here. Widen the dates or generate a new app to see activity.</p>
            )}

            <details className="mt-3 text-[11px] text-[#456654]">
              <summary className="cursor-pointer font-semibold hover:text-[#245c4b]">Daily breakdown ({days.length} days)</summary>
              <div className="mt-2 max-h-[220px] overflow-auto rounded-lg border border-[#e6e1d6]">
                <table className="w-full text-left">
                  <caption className="sr-only">Projects created per day</caption>
                  <thead className="sticky top-0 bg-[#f4f1e8] text-[10px] uppercase tracking-[.1em] text-[#708074]"><tr><th scope="col" className="px-3 py-1.5">Date</th><th scope="col" className="px-3 py-1.5 text-right">Created</th></tr></thead>
                  <tbody>
                    {days.map((d) => (
                      <tr key={d.date} className="border-t border-[#efebe2]"><td className="px-3 py-1.5">{fullDate(d.date)}</td><td className="px-3 py-1.5 text-right font-mono">{d.count}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </>
        ) : null}
      </div>
    </section>
  );
}
