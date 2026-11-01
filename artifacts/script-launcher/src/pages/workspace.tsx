import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  getGetProjectQueryKey, getGetProjectVersionQueryKey, getHealthCheckQueryKey, getListProjectsQueryKey, getGetProjectAnalyticsQueryKey, getGetAppsScriptConfigQueryKey,
  useDeployAppsScript, useStartAppsScriptGeneration, useGetAppsScriptConfig, useGetProject, useGetProjectVersion,
  useHealthCheck, useListProjects, useReviewProjectVersion, useGetProjectAnalytics, useStartAppsScriptPreparation,
} from '@workspace/api-client-react';
import type { AppsScriptDeployment, AppsScriptDraft, AppsScriptPreparedRequirements } from '@workspace/api-client-react';
import { ArrowRight, ChevronDown, CircleAlert, Database, Globe2, LoaderCircle, LockKeyhole, RefreshCw, ScanEye, ShieldCheck, X } from 'lucide-react';
import VoiceInstructions from '@/components/voice-instructions';
import { SourceReview } from '@/components/source-review';
import { RequirementsReview } from '@/components/requirements-review';
import { AppPreview } from '@/components/app-preview';
import type { LiveBuild } from '@/components/app-preview';
import { CodeViewer } from '@/components/code-viewer';
import { ProjectPanel } from '@/components/project-panel';
import { ProjectAnalyticsPanel } from '@/components/project-analytics';
import { ReferenceFiles, formatBytes } from '@/components/reference-files';
import { DeploymentCard } from '@/components/deployment-card';
import { Mark } from '@/components/brand';
import { useGoogleAuth } from '@/hooks/use-google-auth';
import { useGenerationTracker } from '@/hooks/use-generation-tracker';
import { GenerationStatus } from '@/components/generation-status';

type Notice = { kind: 'conflict' | 'storage' | 'info'; text: string } | null;
const SCOPE = 'project-scoped';
function localToday() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function errStatus(error: unknown): number | undefined {
  return typeof error === 'object' && error && 'status' in error ? Number((error as { status: unknown }).status) : undefined;
}
function errMessage(error: unknown) {
  if (error && typeof error === 'object' && 'data' in error) {
    const data = (error as { data: unknown }).data;
    if (data && typeof data === 'object' && 'error' in data && typeof data.error === 'string') return data.error;
  }
  return error instanceof Error ? error.message : 'Please try again.';
}

export default function Workspace() {
  const queryClient = useQueryClient();
  const configQuery = useGetAppsScriptConfig({ query: { queryKey: getGetAppsScriptConfigQueryKey(), refetchInterval: 60000 } });
  const healthQuery = useHealthCheck({ query: { queryKey: getHealthCheckQueryKey(), refetchInterval: 45000 } });
  const config = configQuery.data;

  const [epoch, setEpoch] = useState(0);
  const [today, setToday] = useState(localToday);
  const [startDate, setStartDate] = useState(localToday);
  const [endDate, setEndDate] = useState(localToday);
  const [timeZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
  const [description, setDescription] = useState('');
  const [voiceActive, setVoiceActive] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [fileError, setFileError] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedVersion, setSelectedVersion] = useState<number | null>(null);
  const [draft, setDraft] = useState<AppsScriptDraft | null>(null);
  const [prepared, setPrepared] = useState<AppsScriptPreparedRequirements | null>(null);
  const [confirmedDescription, setConfirmedDescription] = useState('');
  const [preparationExpired, setPreparationExpired] = useState(false);
  const [approved, setApproved] = useState(false);
  const [expired, setExpired] = useState(false);
  const [deployment, setDeployment] = useState<AppsScriptDeployment | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [showScopes, setShowScopes] = useState(false);
  const pendingDeepLink = useRef<string | null>(null);

  const resetMutationsRef = useRef<() => void>(() => {});

  const auth = useGoogleAuth(config, () => {
    void queryClient.cancelQueries({ queryKey: [SCOPE] });
    queryClient.removeQueries({ queryKey: [SCOPE] });
    setEpoch((e) => e + 1);
    setDraft(null);
    setPrepared(null);
    setConfirmedDescription('');
    setApproved(false);
    setDeployment(null);
    setNotice(null);
    resetMutationsRef.current();
  });
  const { token, setToken, setAuthMessage } = auth;
  const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
  const scope = [SCOPE, epoch] as const;

  const generate = useStartAppsScriptGeneration({ mutation: { gcTime: 0, retry: false }, request: { headers } });
  const prepare = useStartAppsScriptPreparation({ mutation: { gcTime: 0, retry: false }, request: { headers } });
  const deploy = useDeployAppsScript({ mutation: { gcTime: 0 }, request: { headers } });
  const review = useReviewProjectVersion({ mutation: { gcTime: 0 }, request: { headers } });
  resetMutationsRef.current = () => { generate.reset(); prepare.reset(); deploy.reset(); review.reset(); };
  const tracker = useGenerationTracker({
    token, epoch,
    onUnauthorized: () => { setToken(null); setAuthMessage('Reconnect Google to see the generation result. Reconnecting does not cancel the job.'); },
    onCompleted: (job) => {
      if (job.draft) {
        const result = job.draft;
        setDraft(result); setPrepared(null); setConfirmedDescription(''); setApproved(false);
        if (result.projectId) {
          setSelectedId(result.projectId); setSelectedVersion(result.version ?? null); invalidateProject(result.projectId);
        } else setNotice({ kind: 'storage', text: 'Your draft is ready but was not saved to project history. Review it before it expires.' });
      }
      if (job.prepared) { setPrepared(job.prepared); setConfirmedDescription(job.prepared.description); }
    },
  });
  const [refreshingProjects, setRefreshingProjects] = useState(false);
  useEffect(() => {
    if (tracker.job?.state === 'running') {
      generate.reset(); prepare.reset(); setNotice(null);
    }
  }, [tracker.job?.id, tracker.job?.state]);

  const projectsQuery = useListProjects({
    query: { queryKey: [...scope, ...getListProjectsQueryKey()], enabled: !!token, staleTime: 20_000, refetchOnWindowFocus: true, retry: false },
    request: { headers },
  });
  const dateValidation = !startDate || !endDate ? 'Select both From Date and To Date.'
    : startDate > endDate ? 'From Date must be on or before To Date.'
    : (Date.parse(endDate) - Date.parse(startDate)) / 86_400_000 + 1 > 3660 ? 'Choose a range of at most 3,660 days (about 10 years).' : null;
  const analyticsQuery = useGetProjectAnalytics({ startDate, endDate, timeZone }, {
    query: { queryKey: [...scope, ...getGetProjectAnalyticsQueryKey({ startDate, endDate, timeZone })], enabled: !!token && !dateValidation, staleTime: 0, refetchOnWindowFocus: true, retry: false },
    request: { headers },
  });
  const todayQuery = useGetProjectAnalytics({ startDate: today, endDate: today, timeZone }, {
    query: { queryKey: [...scope, ...getGetProjectAnalyticsQueryKey({ startDate: today, endDate: today, timeZone })], enabled: !!token, staleTime: 0, refetchOnWindowFocus: true, refetchInterval: 60_000, retry: false },
    request: { headers },
  });
  useEffect(() => {
    const updateToday = () => setToday(localToday());
    const interval = window.setInterval(updateToday, 60_000);
    window.addEventListener('focus', updateToday);
    document.addEventListener('visibilitychange', updateToday);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', updateToday);
      document.removeEventListener('visibilitychange', updateToday);
    };
  }, []);
  const detailQuery = useGetProject(selectedId ?? '', {
    query: { queryKey: [...scope, ...getGetProjectQueryKey(selectedId ?? '')], enabled: !!token && !!selectedId, staleTime: 15_000, refetchOnWindowFocus: true, retry: false },
    request: { headers },
  });
  const latestVersion = detailQuery.data?.project.latestVersion ?? projectsQuery.data?.find((p) => p.id === selectedId)?.latestVersion ?? null;
  const viewVersion = selectedId ? (selectedVersion ?? latestVersion) : null;
  const versionQuery = useGetProjectVersion(selectedId ?? '', viewVersion ?? 0, {
    query: { queryKey: [...scope, ...getGetProjectVersionQueryKey(selectedId ?? '', viewVersion ?? 0)], enabled: !!token && !!selectedId && !!viewVersion, staleTime: 60_000, refetchOnWindowFocus: true, retry: false },
    request: { headers },
  });

  // Deep link: read once on mount, apply once authorized and list is loaded.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('project');
    if (id && /^[0-9a-f-]{36}$/i.test(id)) pendingDeepLink.current = id;
  }, []);
  useEffect(() => {
    const id = pendingDeepLink.current;
    if (!id || !token || !projectsQuery.data) return;
    pendingDeepLink.current = null;
    if (projectsQuery.data.some((p) => p.id === id)) { setSelectedId(id); setSelectedVersion(null); }
    else setNotice({ kind: 'info', text: 'The linked project was not found in this Google account.' });
  }, [token, projectsQuery.data]);

  // Reflect selection in URL so it can be bookmarked.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (selectedId) url.searchParams.set('project', selectedId); else if (!pendingDeepLink.current) url.searchParams.delete('project');
    window.history.replaceState(window.history.state, '', url);
  }, [selectedId]);

  // Any 401 from project queries means the token is no longer valid.
  const queryUnauthorized = [projectsQuery.error, detailQuery.error, versionQuery.error, analyticsQuery.error, todayQuery.error].some((e) => errStatus(e) === 401);
  useEffect(() => {
    if (!queryUnauthorized) return;
    setToken(null);
    setAuthMessage('Your Google session expired. Reconnect to continue managing projects.');
  }, [queryUnauthorized, setToken, setAuthMessage]);

  useEffect(() => {
    setExpired(false);
    if (!draft) return;
    const remaining = new Date(draft.expiresAt).getTime() - Date.now();
    if (remaining <= 0) { setExpired(true); setApproved(false); return; }
    const timer = window.setTimeout(() => { setExpired(true); setApproved(false); }, remaining);
    return () => window.clearTimeout(timer);
  }, [draft]);

  useEffect(() => {
    setPreparationExpired(false);
    if (!prepared) return;
    const remaining = Date.parse(prepared.expiresAt) - Date.now();
    if (remaining <= 0) { setPreparationExpired(true); return; }
    const timer = window.setTimeout(() => setPreparationExpired(true), remaining);
    return () => window.clearTimeout(timer);
  }, [prepared]);

  const allowedExtensions = config?.allowedExtensions ?? ['xlsx', 'xls', 'csv', 'pdf', 'docx', 'txt'];
  const maxFiles = config?.maxFileCount ?? 5;
  const maxFileSize = config?.maxFileSizeBytes ?? 10 * 1024 * 1024;
  const maxChars = config?.maxDescriptionCharacters ?? 200000;
  const busy = tracker.busy || generate.isPending || prepare.isPending || deploy.isPending || review.isPending;
  const isUpdate = !!selectedId;
  const updateReady = !isUpdate || (!!viewVersion && !!latestVersion);
  const canGenerate = !!config?.googleClientId && !!config?.claudeReady && !!token && description.trim().length >= 10 && !busy && !voiceActive && !draft && updateReady;
  const canDeploy = !!config?.googleClientId && !!token && !!draft && !expired && !busy;

  function invalidateProject(id?: string | null) {
    void queryClient.invalidateQueries({ queryKey: [...scope, ...getListProjectsQueryKey()] });
    void queryClient.invalidateQueries({ queryKey: [...scope, ...getGetProjectAnalyticsQueryKey()] });
    if (id) void queryClient.invalidateQueries({ queryKey: [...scope, ...getGetProjectQueryKey(id)] });
  }

  function handleApiError(error: unknown, projectId?: string | null, fromReview = false) {
    const status = errStatus(error);
    // Operation conflicts are not stale-project conflicts. Keep the original
    // actionable busy message instead of claiming project history changed.
    if (status === 409 && typeof error === 'object' && error && 'headers' in error && (error.headers as Headers)?.get?.('Retry-After')) return;
    if (status === 401) { setToken(null); setAuthMessage('Google rejected the session. Reconnect and try again; your description is still here.'); }
    else if (status === 409 && fromReview) { invalidateProject(projectId); setNotice({ kind: 'conflict', text: 'This version was already sent to Google, so it cannot be re-approved. Request a change to create a new version instead.' }); }
    else if (status === 409) { invalidateProject(projectId); setNotice({ kind: 'conflict', text: 'This project changed in another session. History has been refreshed. Review the latest version, then submit your change again.' }); }
    else if (status === 503) setNotice({ kind: 'info', text: errMessage(error) });
  }

  function clearWork() {
    tracker.dismiss();
    setDescription(''); setFiles([]); setFileError(''); setDraft(null); setPrepared(null); setConfirmedDescription(''); setApproved(false); setNotice(null);
    resetMutationsRef.current();
  }

  function confirmLeave() {
    if (busy) return false;
    const dirty = description.trim().length > 0 || files.length > 0 || !!draft || !!prepared;
    return !dirty || window.confirm('You have an unsaved description, reference files, or an open review. Discard them?');
  }

  function selectProject(id: string | null) {
    if (id && id === selectedId && selectedVersion === null) return;
    if (!confirmLeave()) return;
    clearWork(); setDeployment(null); setSelectedId(id); setSelectedVersion(null);
  }
  function selectVersion(version: number) {
    if (version === viewVersion) return;
    if (!confirmLeave()) return;
    clearWork(); setDeployment(null); setSelectedVersion(version);
  }

  function discardDraft() {
    if (busy) return;
    setDraft(null); setPrepared(null); setConfirmedDescription(''); setApproved(false); resetMutationsRef.current();
  }
  function editInputs() { if (draft || prepared) discardDraft(); else setApproved(false); }

  function addFiles(list: FileList | File[]) {
    if (busy) return;
    setFileError('');
    const exts = allowedExtensions.map((e) => e.replace(/^\./, '').toLowerCase());
    const accepted: File[] = [];
    for (const file of Array.from(list)) {
      const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
      if (!exts.includes(ext)) { setFileError(`${file.name} is not a supported file type.`); continue; }
      if (file.size > maxFileSize) { setFileError(`${file.name} is larger than the ${formatBytes(maxFileSize)} limit.`); continue; }
      if (files.length + accepted.length >= maxFiles) { setFileError(`You can add up to ${maxFiles} reference files.`); break; }
      if ([...files, ...accepted].some((x) => x.name === file.name && x.size === file.size)) continue;
      accepted.push(file);
    }
    if (accepted.length) { editInputs(); setFiles((c) => [...c, ...accepted]); }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    generateRequirements();
  }

  function generateRequirements(resumeId?: string) {
    const savedResume = !!resumeId && tracker.job?.errorCode === 'generation_recoverable';
    if (savedResume ? !token || busy : !canGenerate) return;
    if (!savedResume && prepared && (preparationExpired || Date.parse(prepared.expiresAt) <= Date.now() ||
        confirmedDescription.trim().length < 10 || confirmedDescription.length > maxChars ||
        prepared.fixedTokenUpperBound + new TextEncoder().encode(confirmedDescription).length > prepared.inputProcessing.inputTokenBudget)) return;
    setFileError(''); setNotice(null); setApproved(false); deploy.reset();
    const projectId = selectedId;
    const updateFields = projectId && viewVersion && latestVersion ? { projectId, baseVersion: viewVersion, expectedVersion: latestVersion } : {};
    const requestId = tracker.start(resumeId);
    generate.mutate({ data: savedResume ? { requestId, resume: true, description: 'Resume the original saved build without changing its requirements.' }
      : { requestId, ...(resumeId ? { resume: true } : {}), description, ...(prepared ? { preparationToken: prepared.preparationToken, confirmedDescription } : files.length ? { files } : {}), ...updateFields } }, {
      onSuccess: (result) => {
        tracker.acceptJob(result);
        generate.reset();
        void tracker.refresh();
      },
      onError: (error) => { if (tracker.startFailed(error)) generate.reset(); else handleApiError(error, projectId); },
    });
  }

  function prepareRequirements() {
    if (!canGenerate || prepared) return;
    setNotice(null); setApproved(false); generate.reset(); deploy.reset();
    const projectId = selectedId;
    const updateFields = projectId && viewVersion && latestVersion ? { projectId, baseVersion: viewVersion, expectedVersion: latestVersion } : {};
    const requestId = tracker.start();
    prepare.mutate({ data: { requestId, description, ...(files.length ? { files } : {}), ...updateFields } }, {
      onSuccess: (result) => {
        tracker.acceptJob(result); prepare.reset(); void tracker.refresh();
      },
      onError: (error) => { if (tracker.startFailed(error)) prepare.reset(); else handleApiError(error, projectId); },
    });
  }

  async function refreshProjects() {
    if (!token || refreshingProjects) return;
    setRefreshingProjects(true);
    try {
      await Promise.all([
        projectsQuery.refetch(), ...(dateValidation ? [] : [analyticsQuery.refetch()]), todayQuery.refetch(), tracker.refresh(),
        ...(selectedId ? [detailQuery.refetch(), ...(viewVersion ? [versionQuery.refetch()] : [])] : []),
      ]);
    } finally { setRefreshingProjects(false); }
  }

  function reviewVersion() {
    if (!selectedId || !viewVersion || busy) return;
    if ((description.trim() || files.length || prepared) && !window.confirm('Review the saved source instead of applying your pending changes? The changes will not be included in this deployment.')) return;
    if (draft && !window.confirm('Close the open review and start a fresh review of this saved version?')) return;
    setDraft(null); setPrepared(null); setConfirmedDescription(''); setApproved(false); setNotice(null); deploy.reset();
    const projectId = selectedId;
    review.mutate({ projectId, version: viewVersion }, {
      onSuccess: (result) => { setDraft(result); review.reset(); },
      onError: (error) => handleApiError(error, projectId, true),
    });
  }

  function approveDeployment() {
    if (!canDeploy || !approved || !draft || Date.parse(draft.expiresAt) <= Date.now()) return;
    const projectId = draft.projectId ?? selectedId;
    deploy.mutate({ data: { approved: true, draft } }, {
      onSuccess: (result) => {
        setDeployment(result); setDraft(null); setApproved(false); deploy.reset();
        invalidateProject(projectId);
        if (projectId && draft.version) void queryClient.invalidateQueries({ queryKey: [...scope, ...getGetProjectVersionQueryKey(projectId, draft.version)] });
      },
      onError: (error) => {
        handleApiError(error, projectId);
        if (errStatus(error) === 502) { setDraft(null); setApproved(false); }
      },
    });
  }

  const savedVersion = versionQuery.data && versionQuery.data.projectId === selectedId ? versionQuery.data : undefined;
  const previewFiles = draft?.files ?? savedVersion?.files ?? null;
  const previewLabel = draft
    ? `${draft.title} · ${draft.version ? `review of v${draft.version}` : 'unsaved draft'}`
    : savedVersion ? `${savedVersion.title} · saved v${savedVersion.version}` : 'No app loaded';
  const deployedUrl = draft ? undefined : savedVersion?.deployment?.webAppUrl ?? deployment?.webAppUrl;
  const tj = tracker.job;
  const snapshot = tj?.preview ?? null;
  const live: LiveBuild | null = draft ? null
    : tj && tj.kind === 'generation' && tj.state === 'running' ? { phase: 'running', stage: tj.stage, message: tj.message, startedAt: tj.startedAt, preview: snapshot }
    : tj && tj.kind === 'generation' && tj.state === 'failed' ? { phase: tj.errorCode === 'generation_recoverable' ? 'paused' : 'failed', stage: tj.stage, message: tj.message, startedAt: tj.startedAt, preview: snapshot }
    : !tj && tracker.busy ? { phase: 'connecting', message: 'Confirming the build has started. Your brief is unchanged.' }
    : null;
  const actionError = generate.error || prepare.error || deploy.error || review.error;
  const aiUnavailable = Boolean(actionError && typeof actionError === 'object' && 'data' in actionError &&
    (actionError.data as { code?: string } | null)?.code === 'ai_authorization_unavailable');

  return (
    <main className="min-h-[100dvh] bg-[#f5f1e8] text-[#18392f]">
      <div className="pointer-events-none fixed inset-0 paper-grid opacity-[.27]" />
      <div className="relative mx-auto max-w-[1600px] px-4 pb-10 sm:px-6 lg:px-8">
        <header className="flex h-[68px] items-center justify-between gap-4 border-b border-[#18392f]/10">
          <div className="flex items-center gap-4"><Mark /><span className="hidden text-[12px] text-[#62766c] md:block">Maintain the small Google tools you own. Every Google write waits for your review.</span></div>
          <div data-testid="status-health" className="flex items-center gap-2 rounded-full border border-[#18392f]/10 bg-[#fbf8f1]/75 px-3 py-1.5 text-[11px] font-semibold tracking-wide text-[#546c61]">
            <span className={`h-1.5 w-1.5 rounded-full ${healthQuery.isError || aiUnavailable ? 'bg-[#c45b4c]' : healthQuery.isLoading ? 'animate-pulse bg-[#cf9a51]' : 'bg-[#44856d]'}`} />
            {healthQuery.isLoading ? 'Checking service' : aiUnavailable ? 'AI authorization unavailable' : healthQuery.isError ? 'Service unavailable' : 'Service online'}
            {healthQuery.isError && <button type="button" data-testid="button-retry-health" onClick={() => healthQuery.refetch()} aria-label="Retry service status" className="rounded p-0.5 hover:bg-[#eef0e8]"><RefreshCw size={12} /></button>}
          </div>
        </header>

        <div className="mt-5 grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:gap-6">
          {/* LEFT */}
          <div className="rise-in min-w-0 space-y-4">
            {/* Google connection */}
            <section className="rounded-[20px] border border-[#ded9ce] bg-[#fbf9f3] p-4 sm:p-5">
              {configQuery.isLoading ? (
                <div aria-label="Loading Google setup"><div className="shimmer mb-3 h-3 w-40 rounded" /><div className="shimmer h-2.5 w-64 max-w-full rounded" /></div>
              ) : configQuery.isError ? (
                <div role="alert" className="flex items-start gap-3 text-[12px] text-[#754a3d]">
                  <CircleAlert size={17} className="mt-0.5 shrink-0 text-[#bd654e]" />
                  <div className="flex-1"><strong className="block font-semibold">Setup information unavailable</strong><span className="mt-1 block text-[#987364]">The generator couldn't load its Google setup. Your brief is still here.</span></div>
                  <button type="button" data-testid="button-retry-config" onClick={() => configQuery.refetch()} className="rounded-lg border border-[#d9b7ab] px-2.5 py-1.5 font-semibold text-[#8b4e3d] hover:bg-[#f9e8df]">Retry</button>
                </div>
              ) : !config?.googleClientId ? (
                <div role="status" data-testid="status-google-setup-required" className="flex items-start gap-3">
                  <LockKeyhole size={17} className="mt-0.5 shrink-0 text-[#9c7841]" />
                  <div><p className="text-[12px] font-bold text-[#655537]">Google OAuth setup needed</p><p className="mt-1 text-[11px] leading-5 text-[#8a7954]">A Google client ID has not been configured yet. Projects and deployment will be available once setup is complete.</p></div>
                </div>
              ) : (
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-3">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#e7f0e7] text-[#4d8064]"><Globe2 size={18} /></span>
                    <div><p data-testid="status-google-connection" className="text-[12px] font-bold text-[#365344]">{token ? 'Google account connected' : 'Authorize with Google'}</p><p className="mt-0.5 text-[10px] text-[#929c93]">{token ? 'Secure session · restored after refresh until Google access expires' : 'Needed to list your projects, generate and publish'}</p></div>
                  </div>
                  <button type="button" data-testid="button-google-authorize" disabled={auth.oauthLoading || busy}
                    onClick={token ? () => { if (confirmLeave()) { clearWork(); setSelectedId(null); setSelectedVersion(null); setToken(null); } } : auth.connect}
                    className={`inline-flex h-9 items-center justify-center gap-2 rounded-lg px-3.5 text-[11px] font-bold transition active:scale-[.98] disabled:cursor-wait disabled:opacity-60 ${token ? 'border border-[#dce2d8] bg-white text-[#557062] hover:bg-[#f4f5ee]' : 'bg-[#245c4b] text-[#fffaf1] hover:bg-[#194b3c]'}`}>
                    {auth.oauthLoading ? <LoaderCircle size={14} className="animate-spin" /> : token ? <><X size={13} /> Disconnect</> : <><LockKeyhole size={13} /> Continue with Google</>}
                  </button>
                </div>
              )}
              {config && !config.claudeReady && (
                <p role="status" className="mt-3 flex items-start gap-2 rounded-lg bg-[#fbf2dc] px-3 py-2 text-[11px] leading-5 text-[#8a7954]"><CircleAlert size={14} className="mt-0.5 shrink-0" />AI generation is unavailable or not configured. Status is checked again every minute. Saved projects and reviews still work.</p>
              )}
              {auth.authMessage && <p role="alert" data-testid="status-auth-message" className="mt-3 flex items-center gap-2 text-[11px] text-[#b95545]"><CircleAlert size={13} />{auth.authMessage}</p>}
              {config?.oauthScopes && config.oauthScopes.length > 0 && (
                <div className="mt-3">
                  <button type="button" data-testid="button-toggle-scopes" aria-expanded={showScopes} onClick={() => setShowScopes((o) => !o)} className="inline-flex items-center gap-1.5 text-[10px] font-medium text-[#7d8d82] hover:text-[#3d6754]">
                    <ShieldCheck size={13} /> Review Google permissions <ChevronDown size={12} className={`transition-transform ${showScopes ? 'rotate-180' : ''}`} />
                  </button>
                  {showScopes && <div className="mt-2 rounded-lg bg-[#f1f1e9] p-3 text-[10px] leading-5 text-[#708076]">
                    <p className="mb-2">ScriptLaunch requests permission to create and update Apps Script projects, publish deployments, and access Drive files created or opened with this app. These are launcher permissions, separate from services the generated app may request when it runs.</p>
                    {config.oauthScopes.map((s) => <div key={s} className="break-all">{s}</div>)}
                  </div>}
                </div>
              )}
            </section>

            <ProjectPanel
              connected={!!token}
              projects={projectsQuery.data}
              projectsLoading={projectsQuery.isLoading}
              projectsError={projectsQuery.isError && errStatus(projectsQuery.error) !== 401 ? (errStatus(projectsQuery.error) === 503 ? 'Project storage is unavailable right now.' : 'Projects could not be loaded.') : null}
              onRetryProjects={() => projectsQuery.refetch()}
              projectsRefreshing={refreshingProjects}
              onRefreshProjects={refreshProjects}
              selectedId={selectedId}
              detail={detailQuery.data?.project.id === selectedId ? detailQuery.data : undefined}
              detailLoading={detailQuery.isLoading}
              viewVersion={viewVersion}
              onSelectProject={selectProject}
              onSelectVersion={selectVersion}
              disabled={busy}
            />

            <ProjectAnalyticsPanel
              startDate={startDate} endDate={endDate} timeZone={timeZone}
              onStartDateChange={setStartDate} onEndDateChange={setEndDate}
              connected={!!token} data={analyticsQuery.data}
              loading={analyticsQuery.isFetching}
              validationError={dateValidation}
              error={analyticsQuery.isError && errStatus(analyticsQuery.error) !== 401 ? errMessage(analyticsQuery.error) : null}
              onRetry={() => { void analyticsQuery.refetch(); }}
              todayProgress={{
                date: today, timeZone, connected: !!token, data: todayQuery.data,
                loading: todayQuery.isFetching,
                error: todayQuery.isError && errStatus(todayQuery.error) !== 401 ? errMessage(todayQuery.error) : null,
                onRetry: () => { void todayQuery.refetch(); },
              }}
            />

            {notice && (
              <div role={notice.kind === 'info' ? 'status' : 'alert'} data-testid={`status-notice-${notice.kind}`} className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-[11px] leading-5 ${notice.kind === 'storage' ? 'border-[#e5d0a8] bg-[#fbf2dc] text-[#6f5b33]' : 'border-[#e8c8bb] bg-[#fff1ea] text-[#8b4e3d]'}`}>
                {notice.kind === 'storage' ? <Database size={15} className="mt-0.5 shrink-0" /> : <CircleAlert size={15} className="mt-0.5 shrink-0" />}
                <span className="flex-1">{notice.text}</span>
                <button type="button" data-testid="button-dismiss-notice" onClick={() => setNotice(null)} aria-label="Dismiss" className="rounded p-0.5 hover:bg-black/5"><X size={13} /></button>
              </div>
            )}

            <form onSubmit={submit} className="overflow-hidden rounded-[20px] border border-[#ded9ce] bg-[#fbf9f3] shadow-[0_16px_60px_-38px_rgba(30,62,48,.32)]">
              <div className="flex items-center justify-between border-b border-[#e9e4d9] px-5 py-3.5">
                <div className="flex items-center gap-3">
                  <span className="grid h-8 w-8 place-items-center rounded-full bg-[#f7e7dd] font-mono text-[12px] font-medium text-[#b96248]">{isUpdate ? 'Δ' : '01'}</span>
                  <div>
                    <h2 data-testid="text-input-mode" className="font-[Manrope] text-[15px] font-bold tracking-[-.025em]">{isUpdate ? `Request changes${viewVersion ? ` from v${viewVersion}` : ''}` : 'Describe a new app'}</h2>
                    <p className="text-[11px] text-[#88958d]">{isUpdate ? `Creates a new saved version${latestVersion ? ` (v${latestVersion + 1})` : ''}. Earlier versions stay intact.` : 'Generation saves it as a new project.'}</p>
                  </div>
                </div>
                <span className="hidden font-mono text-[10px] text-[#9ca69f] sm:block">GENERATE · REVIEW · DEPLOY</span>
              </div>
              <div className="space-y-5 px-5 py-5">
                <div>
                  <label htmlFor="project-description" className="mb-2 block text-[12px] font-bold text-[#334e42]">{isUpdate ? 'What should change?' : 'What should your web app do?'}</label>
                  <textarea id="project-description" data-testid="input-project-description" value={description}
                    onChange={(e) => { editInputs(); setDescription(e.target.value); }} disabled={busy} maxLength={maxChars} rows={5}
                    placeholder={isUpdate ? 'For example: Add a "returned" checkbox to each booking and hide returned items from the main list.' : "For example: Build a simple equipment checkout tool for our studio. Let the team reserve gear by date, see what's available, and mark items as returned."}
                    className="w-full resize-y rounded-xl border border-[#dcd8ce] bg-[#fffdf8] px-4 py-3 text-[14px] leading-6 text-[#244237] outline-none transition placeholder:text-[#a4aaa3] focus:border-[#4a8a70] focus:ring-4 focus:ring-[#4a8a70]/10" />
                  <VoiceInstructions key={`${epoch}:${selectedId ?? 'new'}:${selectedVersion ?? 'latest'}`}
                    value={description} disabled={busy} maxLength={maxChars} onActiveChange={setVoiceActive}
                    onChange={(text) => { editInputs(); setDescription(text); }} />
                  <div className="mt-2 flex items-center justify-between gap-4 text-[11px]">
                    <span className={description.trim().length > 0 && description.trim().length < 10 ? 'text-[#bc624d]' : 'text-[#8b9990]'}>
                      {description.trim().length < 10 ? 'Add at least 10 characters to continue.' : 'Long briefs are condensed to fit the model budget. Review the requirements used before approving.'}
                    </span>
                    <span className="shrink-0 font-mono text-[#a0a89f]">{description.length.toLocaleString()} / {maxChars.toLocaleString()}</span>
                  </div>
                  <p data-testid="input-token-estimate" className="mt-2 text-[11px] leading-5 text-[#62766c]">
                    Description UTF-8 safety bound: {new TextEncoder().encode(description).length.toLocaleString()} tokens before condensation (files and prompt overhead not included; not an exact token count).
                    {' '}Apps use Antigravity and are generated file by file with a bounded token budget. Larger apps take longer and use more AI credits.
                  </p>
                  <p data-testid="ai-quota-notice" className="mt-1 text-[11px] leading-5 text-[#62766c]">
                    AI work across ScriptLaunch projects shares a 60 requests/minute and 100K token/minute safety budget. Requests may wait for capacity; Google’s daily quota and other apps using the same Google project still apply. Antigravity requires Google-hosted interaction storage.
                  </p>
                </div>
                <ReferenceFiles files={files} allowedExtensions={allowedExtensions} maxFiles={maxFiles} maxFileSize={maxFileSize} disabled={busy} error={fileError}
                  onAdd={addFiles} onRemove={(i) => { editInputs(); setFiles((c) => c.filter((_, j) => j !== i)); }} />
              </div>

              <div className="border-t border-[#e9e4d9] bg-[#f8f6ef] px-5 py-5">
                <div className="mb-4">
                  <GenerationStatus job={tracker.job} connecting={tracker.connecting} connectionLost={tracker.connectionLost}
                    onResume={() => { if (tracker.job) generateRequirements(tracker.job.id); }}
                    canResume={tracker.job?.errorCode === 'generation_recoverable' ? !!token && !busy : canGenerate}
                    notificationsEnabled={tracker.notificationsEnabled} onEnableNotifications={tracker.enableNotifications} onDismiss={tracker.dismiss} />
                  {tracker.startMessage && <p role="status" className="mt-3 text-[12px] leading-5 text-[#546c61]">{tracker.startMessage}</p>}
                </div>
                {actionError && (
                  <div role="alert" data-testid="status-deploy-error" className="mb-4 flex items-start gap-2.5 rounded-lg border border-[#e8c8bb] bg-[#fff1ea] px-3.5 py-3 text-[11px] leading-5 text-[#8b4e3d]">
                    <CircleAlert size={15} className="mt-0.5 shrink-0 text-[#ba5e47]" />
                    <span>{deploy.error ? 'Deployment did not finish. ' : review.error ? 'Review could not be opened. ' : prepare.error ? 'Requirements preparation did not finish. ' : 'Generation did not finish. '}{errMessage(actionError)}</span>
                  </div>
                )}
                {draft ? (
                  <SourceReview key={draft.reviewToken} draft={draft} approved={approved} onApprovedChange={setApproved} onDeploy={approveDeployment}
                    onDiscard={discardDraft} deploying={deploy.isPending} canDeploy={canDeploy} expired={expired} />
                ) : prepared ? (
                  <RequirementsReview
                    prepared={prepared}
                    description={confirmedDescription}
                    onDescriptionChange={setConfirmedDescription}
                    onGenerate={() => generateRequirements()}
                    onDiscard={discardDraft}
                    busy={busy}
                    expired={preparationExpired}
                    canGenerate={canGenerate}
                  />
                ) : (
                  <div>
                    <button type="button" data-testid="button-prepare-requirements" disabled={!canGenerate} onClick={prepareRequirements}
                      className="mb-3 flex min-h-11 w-full items-center justify-center rounded-xl border border-[#9cb3a0] px-4 py-3 text-[12px] font-bold text-[#245c4b] transition hover:bg-[#eaf2e9] disabled:cursor-not-allowed disabled:opacity-50">
                      {prepare.isPending || tracker.job?.state === 'running' && tracker.job.kind === 'preparation' ? <><LoaderCircle size={15} className="mr-2 animate-spin" />Preparing requirements</> : 'Prepare & edit requirements first (optional)'}
                    </button>
                    <div className="flex flex-col gap-2.5 sm:flex-row">
                    <button type="submit" data-testid="button-generate" disabled={!canGenerate}
                      className="group flex h-[50px] flex-1 items-center justify-center gap-2.5 rounded-xl bg-[#df785b] px-5 text-[13px] font-bold text-[#fffaf4] shadow-[0_6px_16px_-8px_rgba(178,87,63,.65)] transition duration-200 hover:-translate-y-0.5 hover:bg-[#cd674d] active:translate-y-0 disabled:translate-y-0 disabled:cursor-not-allowed disabled:bg-[#d5d0c5] disabled:text-[#f8f5ed] disabled:shadow-none">
                      {generate.isPending || tracker.job?.state === 'running' && tracker.job.kind === 'generation' ? <><LoaderCircle size={16} className="animate-spin" />{isUpdate ? 'Building new version in phases' : 'Generating app in phases'}</> : <>{isUpdate ? 'Generate new version' : 'Generate for review'} <ArrowRight size={16} className="transition-transform group-hover:translate-x-1" /></>}
                    </button>
                    {isUpdate && (
                      <button type="button" data-testid="button-review-version" disabled={!savedVersion || !!savedVersion.deployment || busy || !token} title={savedVersion?.deployment ? 'Already deployed. Request a change to create a new version.' : undefined} onClick={reviewVersion}
                        className="inline-flex h-[50px] items-center justify-center gap-2 rounded-xl border border-[#c9d6c8] bg-white px-4 text-[12px] font-bold text-[#245c4b] hover:bg-[#eef4ec] disabled:cursor-not-allowed disabled:opacity-50">
                        {review.isPending ? <LoaderCircle size={15} className="animate-spin" /> : <ScanEye size={15} />} Review this version{viewVersion ? ` (v${viewVersion})` : ''}
                      </button>
                    )}
                    </div>
                  </div>
                )}
                <p className="mt-3 flex items-center justify-center gap-1.5 text-center text-[10px] text-[#929c93]"><LockKeyhole size={11} /> Google tokens are encrypted server-side, not in browser storage. Saved versions persist; review approvals are temporary.</p>
              </div>
            </form>

            {deployment && <DeploymentCard deployment={deployment} onNewBuild={() => selectProject(null)} />}

            {selectedId && (versionQuery.isLoading ? (
              <div className="space-y-2 rounded-[18px] border border-[#ded9ce] bg-[#fbf9f3] p-4" aria-label="Loading saved source"><div className="shimmer h-4 w-40 rounded" /><div className="shimmer h-40 rounded" /></div>
            ) : versionQuery.isError && errStatus(versionQuery.error) !== 401 ? (
              <div role="alert" className="flex items-center gap-2 rounded-xl border border-[#e7c2b6] bg-[#fff3ec] px-3.5 py-3 text-[11px] text-[#8b4e3d]">
                <CircleAlert size={14} /><span className="flex-1">This version could not be loaded.</span>
                <button type="button" data-testid="button-retry-version" onClick={() => versionQuery.refetch()} className="rounded-md border border-[#d9b7ab] px-2 py-1 font-semibold">Retry</button>
              </div>
            ) : savedVersion ? (
              <CodeViewer key={`${savedVersion.projectId}-${savedVersion.version}`} files={savedVersion.files} title={`Saved source · v${savedVersion.version}`} />
            ) : null)}
          </div>

          {/* RIGHT */}
          <div className="min-w-0 lg:sticky lg:top-4 lg:h-[calc(100dvh-2rem)]">
            <AppPreview files={previewFiles} label={previewLabel} loading={!draft && !!selectedId && versionQuery.isLoading} deployedUrl={deployedUrl} live={live} />
          </div>
        </div>
      </div>
    </main>
  );
}
