import type { ProjectDetail, SavedProject } from '@workspace/api-client-react';
import { ArrowUpRight, CircleAlert, FolderOpen, GitBranch, Plus, RefreshCw, Rocket } from 'lucide-react';

interface ProjectPanelProps {
  connected: boolean;
  projects: SavedProject[] | undefined;
  projectsLoading: boolean;
  projectsError: string | null;
  onRetryProjects: () => void;
  selectedId: string | null;
  detail: ProjectDetail | undefined;
  detailLoading: boolean;
  viewVersion: number | null;
  onSelectProject: (id: string | null) => void;
  onSelectVersion: (version: number) => void;
  disabled: boolean;
  projectsRefreshing?: boolean;
  onRefreshProjects?: () => void;
}

function when(value: string) {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function ProjectPanel(props: ProjectPanelProps) {
  const { connected, projects, projectsLoading, projectsError, selectedId, detail, detailLoading, viewVersion, disabled } = props;
  return (
    <section data-testid="panel-projects" className="rounded-[20px] border border-[#ded9ce] bg-[#fbf9f3] p-4 sm:p-5">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="grid h-8 w-8 place-items-center rounded-full bg-[#e6eee5] text-[#397259]"><FolderOpen size={15} /></span>
          <div><h2 className="font-[Manrope] text-[15px] font-bold tracking-[-.025em]">Project</h2><p className="text-[11px] text-[#88958d]">Saved after each generation. Google is untouched until you approve.</p></div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
        {connected && props.onRefreshProjects && (
          <button type="button" data-testid="button-refresh-projects" disabled={!!props.projectsRefreshing} onClick={props.onRefreshProjects} aria-label="Refresh projects" title="Refresh projects" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#dcd8ce] bg-white px-2.5 text-[11px] font-bold text-[#456654] transition hover:bg-[#f4f5ee] disabled:opacity-60"><RefreshCw size={13} className={props.projectsRefreshing ? 'animate-spin' : ''} /><span className="hidden sm:inline">{props.projectsRefreshing ? 'Refreshing' : 'Refresh'}</span></button>
        )}
        <button type="button" data-testid="button-new-project" disabled={disabled} onClick={() => props.onSelectProject(null)} className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-[11px] font-bold transition disabled:opacity-50 ${selectedId ? 'border border-[#dcd8ce] bg-white text-[#456654] hover:bg-[#f4f5ee]' : 'bg-[#245c4b] text-[#fffaf1]'}`}><Plus size={13} /> New project</button>
        </div>
      </div>

      {!connected ? (
        <p data-testid="status-projects-locked" className="rounded-lg bg-[#f1f1e9] px-3 py-2.5 text-[11px] leading-5 text-[#6c7d72]">Connect Google above to see the projects you own.</p>
      ) : projectsLoading ? (
        <div className="shimmer h-10 w-full rounded-lg" aria-label="Loading projects" />
      ) : projectsError ? (
        <div role="alert" className="flex items-center gap-2 rounded-lg border border-[#e7c2b6] bg-[#fff3ec] px-3 py-2 text-[11px] text-[#8b4e3d]">
          <CircleAlert size={14} className="shrink-0" /><span className="flex-1">{projectsError}</span>
          <button type="button" data-testid="button-retry-projects" onClick={props.onRetryProjects} className="rounded-md p-1 hover:bg-[#f9e8df]" aria-label="Retry"><RefreshCw size={13} /></button>
        </div>
      ) : (
        <select
          data-testid="select-project"
          value={selectedId ?? ''}
          disabled={disabled}
          onChange={(e) => props.onSelectProject(e.target.value || null)}
          className="h-10 w-full rounded-lg border border-[#dcd8ce] bg-[#fffdf8] px-3 text-[13px] font-semibold text-[#244237] outline-none focus:border-[#4a8a70] focus:ring-4 focus:ring-[#4a8a70]/10"
        >
          <option value="">{projects && projects.length ? 'New project (not saved yet)' : 'No saved projects yet'}</option>
          {projects?.map((p) => <option key={p.id} value={p.id}>{p.title} · v{p.latestVersion}{p.deployment ? ' · live' : ''}</option>)}
        </select>
      )}

      {selectedId && connected && (
        <div className="mt-4">
          {detailLoading ? (
            <div className="space-y-2"><div className="shimmer h-9 rounded-lg" /><div className="shimmer h-9 rounded-lg" /></div>
          ) : detail ? (
            <>
              {detail.project.deployment && (
                <a data-testid="link-project-deployed" href={detail.project.deployment.webAppUrl} target="_blank" rel="noreferrer" className="mb-3 flex items-center gap-2 rounded-lg border border-[#b9d0bf] bg-[#f0f7ee] px-3 py-2 text-[11px] font-semibold text-[#2e5e43] hover:bg-[#e6f1e3]">
                  <Rocket size={13} /> <span className="flex-1 truncate">Live: {detail.project.deployment.webAppUrl}</span><ArrowUpRight size={13} />
                </a>
              )}
              <p className="mb-2 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[.14em] text-[#708074]"><GitBranch size={12} /> Version history</p>
              <ol className="max-h-[220px] space-y-1.5 overflow-auto pr-1">
                {[...detail.versions].sort((a, b) => b.version - a.version).map((v) => {
                  const active = v.version === viewVersion;
                  return (
                    <li key={v.version}>
                      <button type="button" data-testid={`button-version-${v.version}`} disabled={disabled} onClick={() => props.onSelectVersion(v.version)} className={`w-full rounded-lg border px-3 py-2 text-left transition disabled:opacity-60 ${active ? 'border-[#4a8a70] bg-[#eaf2e9]' : 'border-[#e6e1d6] bg-[#fffdf8] hover:border-[#bfcdbf]'}`}>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[10px] font-bold text-[#397259]">v{v.version}</span>
                          <span className="min-w-0 flex-1 truncate text-[12px] font-semibold text-[#334e42]">{v.title}</span>
                          {v.deployment && <span className="rounded bg-[#d6ead8] px-1.5 py-0.5 text-[9px] font-bold text-[#2e5e43]">DEPLOYED</span>}
                        </div>
                        <p className="mt-0.5 line-clamp-1 text-[10px] text-[#7b897e]">{v.baseVersion ? `from v${v.baseVersion} · ` : ''}{when(v.createdAt)} · {v.description}</p>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </>
          ) : null}
        </div>
      )}
    </section>
  );
}
