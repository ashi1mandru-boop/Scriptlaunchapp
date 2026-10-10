import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getHealthCheckQueryKey, useDeployAppsScript, useGenerateAppsScript, useGetAppsScriptConfig, useHealthCheck } from '@workspace/api-client-react';
import type { AppsScriptDeployment, AppsScriptDraft } from '@workspace/api-client-react';
import { SourceReview } from '@/components/source-review';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import { Route, Switch, useLocation, Router as WouterRouter } from 'wouter';
import {
  ArrowRight, ArrowUpRight, Check, CheckCircle2, ChevronDown,
  CircleAlert, CloudUpload, Code2, FileSpreadsheet, FileText,
  FileUp, Globe2, LoaderCircle, LockKeyhole, Plus, RefreshCw,
  ShieldCheck, Sparkles, X,
} from 'lucide-react';

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (options: {
            client_id: string;
            scope: string;
            callback: (response: { access_token?: string; error?: string; error_description?: string }) => void;
            error_callback?: (error: { type?: string; message?: string }) => void;
          }) => { requestAccessToken: (options?: { prompt?: string }) => void };
        };
      };
    };
  }
}

const queryClient = new QueryClient();

function Mark() {
  return (
    <div className="flex items-center gap-2.5" aria-label="ScriptLaunch">
      <span className="grid h-9 w-9 place-items-center rounded-xl bg-[#245c4b] text-[#f8f2e6] shadow-sm">
        <Code2 size={19} strokeWidth={2.2} />
      </span>
      <span className="font-[Manrope] text-[17px] font-extrabold tracking-[-.06em] text-[#18392f]">script<span className="text-[#df785b]">launch</span></span>
    </div>
  );
}

function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fileGlyph(file: File) {
  return /\.(xlsx?|csv)$/i.test(file.name) ? <FileSpreadsheet size={18} /> : <FileText size={18} />;
}

function Home() {
  const configQuery = useGetAppsScriptConfig();
  const healthQuery = useHealthCheck({ query: { queryKey: getHealthCheckQueryKey(), refetchInterval: 45000 } });
  const config = configQuery.data;
  const [description, setDescription] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [token, setToken] = useState<string | null>(null);
  const [authMessage, setAuthMessage] = useState('');
  const [oauthLoading, setOauthLoading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [fileError, setFileError] = useState('');
  const [deployment, setDeployment] = useState<AppsScriptDeployment | null>(null);
  const [draft, setDraft] = useState<AppsScriptDraft | null>(null);
  const [approved, setApproved] = useState(false);
  const [expired, setExpired] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showScopes, setShowScopes] = useState(false);
  const tokenClient = useRef<{ requestAccessToken: (options?: { prompt?: string }) => void } | null>(null);
  const mounted = useRef(true);

  const deploy = useDeployAppsScript({
    mutation: { gcTime: 0 },
    request: { headers: token ? { Authorization: `Bearer ${token}` } : {} },
  });
  const generate = useGenerateAppsScript({
    mutation: { gcTime: 0 },
    request: { headers: token ? { Authorization: `Bearer ${token}` } : {} },
  });

  useEffect(() => {
    setExpired(false);
    if (!draft) return;
    const remaining = new Date(draft.expiresAt).getTime() - Date.now();
    if (remaining <= 0) { setExpired(true); setApproved(false); return; }
    const timer = window.setTimeout(() => { setExpired(true); setApproved(false); }, remaining);
    return () => window.clearTimeout(timer);
  }, [draft]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!config?.googleClientId || !window.google?.accounts?.oauth2) return;
    tokenClient.current = window.google.accounts.oauth2.initTokenClient({
      client_id: config.googleClientId,
      scope: config.oauthScopes.join(' '),
      callback: (response) => {
        if (!mounted.current) return;
        setOauthLoading(false);
        if (response.access_token) {
          setToken(response.access_token);
          setAuthMessage('');
        } else {
          setAuthMessage(response.error_description || response.error || 'Google authorization was not completed.');
        }
      },
      error_callback: (error) => {
        setOauthLoading(false);
        setAuthMessage(error.message || 'Google authorization could not be opened.');
      },
    });
  }, [config?.googleClientId, config?.oauthScopes]);

  useEffect(() => {
    if (!config?.googleClientId || window.google?.accounts?.oauth2) return;
    const existing = document.querySelector<HTMLScriptElement>('script[data-google-identity]');
    if (existing) {
      existing.addEventListener('load', initializeOnLoad);
      return () => existing.removeEventListener('load', initializeOnLoad);
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.dataset.googleIdentity = 'true';
    script.onload = initializeOnLoad;
    script.onerror = () => setAuthMessage('Google authorization could not load. Check your connection and try again.');
    document.head.appendChild(script);
    function initializeOnLoad() {
      if (!mounted.current || !config?.googleClientId || !window.google?.accounts?.oauth2) return;
      tokenClient.current = window.google.accounts.oauth2.initTokenClient({
        client_id: config.googleClientId,
        scope: config.oauthScopes.join(' '),
        callback: (response) => {
          setOauthLoading(false);
          if (response.access_token) {
            setToken(response.access_token);
            setAuthMessage('');
          } else setAuthMessage(response.error_description || response.error || 'Google authorization was not completed.');
        },
        error_callback: (error) => {
          setOauthLoading(false);
          setAuthMessage(error.message || 'Google authorization could not be opened.');
        },
      });
    }
    return () => { script.onload = null; };
  }, [config?.googleClientId, config?.oauthScopes]);

  const allowedExtensions = config?.allowedExtensions ?? ['xlsx', 'xls', 'csv', 'pdf', 'docx', 'txt'];
  const maxFiles = config?.maxFileCount ?? 5;
  const maxFileSize = config?.maxFileSizeBytes ?? 10 * 1024 * 1024;
  const extensionsLabel = allowedExtensions.map((extension) => extension.replace(/^\./, '').toUpperCase()).join(', ');
  const claudeUnavailable = !!config && !config.claudeReady;
  const busy = generate.isPending || deploy.isPending;
  const canGenerate = !!config?.googleClientId && !!config?.claudeReady && !!token && description.trim().length >= 10 && !busy;
  const canDeploy = !!config?.googleClientId && !!token && !!draft && !expired && !busy;

  function discardDraft() {
    if (busy) return;
    setDraft(null);
    setApproved(false);
    generate.reset();
    deploy.reset();
  }

  function addFiles(fileList: FileList | File[]) {
    if (busy) return;
    const incoming = Array.from(fileList);
    setFileError('');
    const accepted: File[] = [];
    for (const file of incoming) {
      const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
      if (!allowedExtensions.map((item) => item.replace(/^\./, '').toLowerCase()).includes(extension)) {
        setFileError(`${file.name} is not a supported file type.`);
        continue;
      }
      if (file.size > maxFileSize) {
        setFileError(`${file.name} is larger than the ${formatBytes(maxFileSize)} limit.`);
        continue;
      }
      if (files.length + accepted.length >= maxFiles) {
        setFileError(`You can add up to ${maxFiles} reference files.`);
        break;
      }
      if (files.some((existing) => existing.name === file.name && existing.size === file.size) ||
          accepted.some((existing) => existing.name === file.name && existing.size === file.size)) continue;
      accepted.push(file);
    }
    if (accepted.length) { discardDraft(); setFiles((current) => [...current, ...accepted]); }
  }

  function connectGoogle() {
    setAuthMessage('');
    if (!tokenClient.current) {
      setAuthMessage('Google authorization is still getting ready. Please try again in a moment.');
      return;
    }
    setOauthLoading(true);
    tokenClient.current.requestAccessToken({ prompt: token ? '' : 'consent' });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canGenerate || draft) return;
    setFileError('');
    setDeployment(null);
    setApproved(false);
    deploy.reset();
    generate.mutate({ data: { description: description.trim(), ...(files.length ? { files } : {}) } }, {
      onSuccess: (result) => {
        setDraft(result);
        setFiles([]);
        generate.reset();
      },
      onError: (error) => {
        if (error.status === 401) setToken(null);
      },
    });
  }

  function approveDeployment() {
    if (!canDeploy || !approved || !draft || Date.parse(draft.expiresAt) <= Date.now()) return;
    deploy.mutate({ data: { approved: true, draft } }, {
      onSuccess: (result) => {
        setDeployment(result);
        setDraft(null);
        setApproved(false);
        setToken(null);
        deploy.reset();
      },
      onError: (error) => {
        if (error.status === 401) setToken(null);
        if (error.status === 502) { setDraft(null); setApproved(false); }
      },
    });
  }

  async function copyLink() {
    if (!deployment) return;
    try {
      await navigator.clipboard.writeText(deployment.webAppUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <main className="min-h-[100dvh] overflow-hidden bg-[#f5f1e8] text-[#18392f]">
      <div className="pointer-events-none fixed inset-0 paper-grid opacity-[.27]" />
      <div className="relative mx-auto max-w-[1240px] px-5 pb-16 sm:px-8 lg:px-12">
        <header className="flex h-[76px] items-center justify-between border-b border-[#18392f]/10">
          <Mark />
          <div className="flex items-center gap-2 rounded-full border border-[#18392f]/10 bg-[#fbf8f1]/75 px-3 py-1.5 text-[11px] font-semibold tracking-wide text-[#546c61]">
            <span className={`h-1.5 w-1.5 rounded-full ${healthQuery.isError ? 'bg-[#c45b4c]' : healthQuery.isLoading ? 'bg-[#cf9a51] animate-pulse' : 'bg-[#44856d]'}`} />
            {healthQuery.isLoading ? 'Checking service' : healthQuery.isError ? 'Service unavailable' : 'Generator online'}
          </div>
        </header>

        <section className="grid items-center gap-10 pb-12 pt-11 sm:pt-14 lg:grid-cols-[1fr_390px] lg:gap-16 lg:pb-[58px] lg:pt-[72px]">
          <div className="rise-in">
            <div className="mb-5 inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[.17em] text-[#55806f]">
              <span className="h-px w-7 bg-[#df785b]" /> From brief to browser
            </div>
            <h1 className="max-w-[720px] font-[Manrope] text-[43px] font-semibold leading-[1.07] tracking-[-.065em] text-[#18392f] sm:text-[58px] lg:text-[68px]">
              Your next tool is<br className="hidden sm:block" /> one good idea <span className="font-medium italic text-[#df785b]">away.</span>
            </h1>
            <p className="mt-5 max-w-[515px] text-[15px] leading-7 text-[#62766c] sm:text-[17px]">
              Tell us what you need. ScriptLaunch builds and deploys a custom Google Apps Script web app, ready to use.
            </p>
          </div>
          <div className="rise-in-delay relative hidden min-h-[228px] items-center justify-center lg:flex">
            <div className="absolute right-[10px] top-2 h-[194px] w-[194px] rounded-full border border-[#245c4b]/10" />
            <div className="absolute right-[31px] top-[23px] h-[152px] w-[152px] rounded-full border border-dashed border-[#245c4b]/20" />
            <div className="absolute right-[47px] top-[39px] h-[120px] w-[120px] rounded-full bg-[#e8e2d4]" />
            <div className="relative z-10 mr-10 flex h-[142px] w-[270px] flex-col justify-between rounded-2xl border border-[#e2ddd2] bg-[#fbf8f1] p-4 shadow-[0_18px_48px_-28px_rgba(30,62,48,.35)]">
              <div className="flex items-center justify-between">
                <div className="flex gap-1.5"><span className="h-2 w-2 rounded-full bg-[#df785b]" /><span className="h-2 w-2 rounded-full bg-[#d5ba7b]" /><span className="h-2 w-2 rounded-full bg-[#7ca88c]" /></div>
                <span className="font-mono text-[9px] tracking-wide text-[#8c988f]">NEW WEB APP</span>
              </div>
              <div className="space-y-2">
                <div className="h-2 w-[46%] rounded-full bg-[#b5cec0]" />
                <div className="h-2 w-[76%] rounded-full bg-[#e7e2d8]" />
                <div className="h-2 w-[60%] rounded-full bg-[#e7e2d8]" />
              </div>
              <div className="flex items-center gap-2 text-[10px] font-semibold text-[#397259]">
                <span className="grid h-5 w-5 place-items-center rounded-md bg-[#e2eee5]"><Check size={12} /></span>
                Live on Google
              </div>
            </div>
            <div className="absolute bottom-[18px] right-[2px] grid h-12 w-12 place-items-center rounded-2xl border border-[#efc3b4] bg-[#fae8de] text-[#b75d45] shadow-sm">
              <Sparkles size={20} />
            </div>
            <div className="absolute left-1 top-[48px] -rotate-6 rounded-lg border border-[#e8d6b6] bg-[#f4e9cf] px-3 py-2 text-[10px] font-medium text-[#836b42] shadow-sm">your brief</div>
            <div className="absolute left-[31px] top-[99px] rotate-[10deg] text-[#b3aa93]"><ArrowRight size={22} /></div>
          </div>
        </section>

        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_328px] lg:gap-8">
          <form onSubmit={submit} className="overflow-hidden rounded-[22px] border border-[#ded9ce] bg-[#fbf9f3] shadow-[0_16px_60px_-38px_rgba(30,62,48,.32)]">
            <div className="flex items-center justify-between border-b border-[#e9e4d9] px-5 py-4 sm:px-7">
              <div className="flex items-center gap-3">
                <span className="grid h-8 w-8 place-items-center rounded-full bg-[#e6eee5] font-mono text-[12px] font-medium text-[#397259]">01</span>
                <div>
                  <h2 className="font-[Manrope] text-[15px] font-bold tracking-[-.025em]">Describe your app</h2>
                  <p className="text-[11px] text-[#88958d]">A clear brief makes a better first build.</p>
                </div>
              </div>
              <span className="hidden font-mono text-[10px] text-[#9ca69f] sm:block">GENERATE · REVIEW · DEPLOY</span>
            </div>

            <div className="space-y-6 px-5 py-6 sm:px-7 sm:py-7">
              <div>
                <label htmlFor="project-description" className="mb-2.5 block text-[12px] font-bold text-[#334e42]">What should your web app do?</label>
                <textarea
                  id="project-description"
                  data-testid="input-project-description"
                  value={description}
                  onChange={(event) => { discardDraft(); setDescription(event.target.value); }}
                  disabled={busy}
                  maxLength={config?.maxDescriptionCharacters ?? 200000}
                  rows={5}
                  placeholder="For example: Build a simple equipment checkout tool for our studio. Let the team reserve gear by date, see what's available, and send a confirmation email."
                  className="w-full resize-y rounded-xl border border-[#dcd8ce] bg-[#fffdf8] px-4 py-3.5 text-[14px] leading-6 text-[#244237] outline-none transition placeholder:text-[#a4aaa3] focus:border-[#4a8a70] focus:ring-4 focus:ring-[#4a8a70]/10"
                />
                <div className="mt-2 flex items-center justify-between gap-4 text-[11px]">
                  <span className={description.trim().length > 0 && description.trim().length < 10 ? 'text-[#bc624d]' : 'text-[#8b9990]'}>
                    {description.trim().length < 10 ? 'Add at least 10 characters to continue.' : 'Long briefs are condensed to fit the model budget. Review the requirements used before approving.'}
                  </span>
                  <span className="shrink-0 font-mono text-[#a0a89f]">{description.length.toLocaleString()} / {(config?.maxDescriptionCharacters ?? 200000).toLocaleString()}</span>
                </div>
                <p data-testid="input-token-estimate" className="mt-2 text-[11px] leading-5 text-[#62766c]">
                  Description UTF-8 safety bound: {new TextEncoder().encode(description).length.toLocaleString()} tokens before condensation (files and prompt overhead not included; not an exact token count).
                  {' '}Code has a separate 8,192-token limit per response and bounded continuation for larger apps.
                </p>
                <p className="mt-1 text-[10px] leading-4 text-[#8b9990]">Condensation and screenshot preparation may use additional AI credits. Inspect the prepared requirements and sources before deployment.</p>
              </div>

              <div>
                <div className="mb-2.5 flex items-end justify-between gap-3">
                  <div>
                    <label className="block text-[12px] font-bold text-[#334e42]" htmlFor="reference-files">Reference documents <span className="font-normal text-[#8b9990]">(optional)</span></label>
                    <p className="mt-1 text-[11px] text-[#8b9990]">Add spreadsheets, PDFs or docs to give your app context.</p>
                  </div>
                  <span className="shrink-0 font-mono text-[10px] text-[#919c94]">{files.length} / {maxFiles}</span>
                </div>
                <label
                  htmlFor="reference-files"
                  data-testid="upload-reference-files"
                  onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
                  onDragLeave={(event) => { event.preventDefault(); setDragging(false); }}
                  onDrop={(event) => { event.preventDefault(); setDragging(false); addFiles(event.dataTransfer.files); }}
                  className={`group flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed px-4 py-5 text-center transition ${dragging ? 'border-[#4a8a70] bg-[#eaf2e9]' : 'border-[#d2d6cc] bg-[#f7f6ef] hover:border-[#7aa087] hover:bg-[#f0f3eb]'}`}
                >
                  <span className="mb-2 grid h-9 w-9 place-items-center rounded-xl bg-[#e8eee5] text-[#54816d] transition group-hover:-translate-y-0.5"><CloudUpload size={19} /></span>
                  <span className="text-[12px] font-semibold text-[#3a584b]">Drop files here or <span className="text-[#458168] underline underline-offset-2">browse</span></span>
                  <span className="mt-1 text-[10px] text-[#929c93]">{extensionsLabel || 'PDF, Excel, Word'} · up to {formatBytes(maxFileSize)} each</span>
                  <input
                    id="reference-files"
                    data-testid="input-reference-files"
                    type="file"
                    disabled={busy}
                    multiple
                    accept={allowedExtensions.map((ext) => ext.startsWith('.') ? ext : `.${ext}`).join(',')}
                    className="sr-only"
                    onChange={(event) => { if (event.target.files) addFiles(event.target.files); event.target.value = ''; }}
                  />
                </label>
                {files.length > 0 && (
                  <div className="mt-2 space-y-2">
                    {files.map((file, index) => (
                      <div key={`${file.name}-${file.size}`} data-testid={`file-reference-${index}`} className="flex items-center gap-3 rounded-lg border border-[#e8e4da] bg-[#fffdf8] px-3 py-2.5">
                        <span className="text-[#668b75]">{fileGlyph(file)}</span>
                        <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-[#405c4d]">{file.name}</span>
                        <span className="font-mono text-[10px] text-[#a0a89f]">{formatBytes(file.size)}</span>
                        <button type="button" disabled={busy} data-testid={`button-remove-file-${index}`} aria-label={`Remove ${file.name}`} onClick={() => { discardDraft(); setFiles((current) => current.filter((_, itemIndex) => itemIndex !== index)); }} className="grid h-7 w-7 place-items-center rounded-md text-[#839087] transition hover:bg-[#f4e5df] hover:text-[#b75d45]"><X size={14} /></button>
                      </div>
                    ))}
                  </div>
                )}
                {fileError && <p role="alert" data-testid="status-upload-error" className="mt-2 flex items-center gap-1.5 text-[11px] text-[#b95545]"><CircleAlert size={13} />{fileError}</p>}
              </div>
            </div>

            <div className="border-t border-[#e9e4d9] bg-[#f8f6ef] px-5 py-5 sm:px-7">
              <div className="mb-4 flex items-center gap-3">
                <span className="grid h-8 w-8 place-items-center rounded-full bg-[#f7e7dd] font-mono text-[12px] font-medium text-[#b96248]">02</span>
                <div>
                  <h2 className="font-[Manrope] text-[15px] font-bold tracking-[-.025em]">Generate, review & approve</h2>
                  <p className="text-[11px] text-[#88958d]">Nothing is created in Google until you explicitly approve deployment.</p>
                </div>
              </div>

              {configQuery.isLoading ? (
                <div className="mb-4 rounded-xl border border-[#e4e0d6] bg-[#fffdf8] p-4" aria-label="Loading Google setup">
                  <div className="shimmer mb-3 h-3 w-40 rounded" /><div className="shimmer h-2.5 w-64 max-w-full rounded" />
                </div>
              ) : configQuery.isError ? (
                <div role="alert" className="mb-4 flex items-start gap-3 rounded-xl border border-[#e7c2b6] bg-[#fff3ec] p-4 text-[12px] text-[#754a3d]">
                  <CircleAlert size={17} className="mt-0.5 shrink-0 text-[#bd654e]" />
                  <div className="flex-1"><strong className="block font-semibold">Setup information unavailable</strong><span className="mt-1 block text-[#987364]">The generator couldn't load its Google setup. Your brief is still here.</span></div>
                  <button type="button" data-testid="button-retry-config" onClick={() => configQuery.refetch()} className="rounded-lg border border-[#d9b7ab] px-2.5 py-1.5 font-semibold text-[#8b4e3d] hover:bg-[#f9e8df]">Retry</button>
                </div>
              ) : !config?.googleClientId ? (
                <div role="status" data-testid="status-google-setup-required" className="mb-4 flex items-start gap-3 rounded-xl border border-[#e5d0a8] bg-[#fbf2dc] px-4 py-3.5">
                  <LockKeyhole size={17} className="mt-0.5 shrink-0 text-[#9c7841]" />
                  <div><p className="text-[12px] font-bold text-[#655537]">Google OAuth setup needed</p><p className="mt-1 text-[11px] leading-5 text-[#8a7954]">A Google client ID has not been configured yet. Your draft is safe; deployment will be available once setup is complete.</p></div>
                </div>
              ) : claudeUnavailable ? (
                <div role="status" className="mb-4 flex items-start gap-3 rounded-xl border border-[#e5d0a8] bg-[#fbf2dc] px-4 py-3.5">
                  <CircleAlert size={17} className="mt-0.5 shrink-0 text-[#9c7841]" />
                  <div><p className="text-[12px] font-bold text-[#655537]">Generation is not ready yet</p><p className="mt-1 text-[11px] leading-5 text-[#8a7954]">The generation service is not configured. Your description and references will stay on this page.</p></div>
                </div>
              ) : (
                <div className="mb-4 flex flex-col gap-3 rounded-xl border border-[#e4e0d6] bg-[#fffdf8] p-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-4">
                  <div className="flex items-center gap-3">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#e7f0e7] text-[#4d8064]"><Globe2 size={18} /></span>
                    <div><p className="text-[12px] font-bold text-[#365344]">{token ? 'Google account connected' : 'Authorize with Google'}</p><p className="mt-0.5 text-[10px] text-[#929c93]">{token ? 'Temporary access · kept only in memory' : 'One-time approval to create and publish your app'}</p></div>
                  </div>
                  <button type="button" data-testid="button-google-authorize" onClick={token ? () => { discardDraft(); setToken(null); } : connectGoogle} disabled={oauthLoading || busy} className={`inline-flex h-9 items-center justify-center gap-2 rounded-lg px-3.5 text-[11px] font-bold transition active:scale-[.98] disabled:cursor-wait disabled:opacity-60 ${token ? 'border border-[#dce2d8] bg-white text-[#557062] hover:bg-[#f4f5ee]' : 'bg-[#245c4b] text-[#fffaf1] hover:bg-[#194b3c]'}`}>
                    {oauthLoading ? <LoaderCircle size={14} className="animate-spin" /> : token ? <><X size={13} /> Disconnect</> : <><LockKeyhole size={13} /> Continue with Google</>}
                  </button>
                </div>
              )}
              {authMessage && <p role="alert" className="mb-3 flex items-center gap-2 text-[11px] text-[#b95545]"><CircleAlert size={13} />{authMessage}</p>}

              {config?.oauthScopes && config.oauthScopes.length > 0 && (
                <div className="mb-4">
                  <button type="button" data-testid="button-toggle-scopes" aria-expanded={showScopes} onClick={() => setShowScopes((open) => !open)} className="inline-flex items-center gap-1.5 text-[10px] font-medium text-[#7d8d82] hover:text-[#3d6754]">
                    <ShieldCheck size={13} /> Review Google permissions <ChevronDown size={12} className={`transition-transform ${showScopes ? 'rotate-180' : ''}`} />
                  </button>
                  {showScopes && <div className="mt-2 rounded-lg bg-[#f1f1e9] p-3 text-[10px] leading-5 text-[#708076]">
                    <p className="mb-2">ScriptLaunch requests permission to create and update Apps Script projects, publish deployments, and access Drive files created or opened with this app. These are launcher permissions, separate from services the generated app may request when it runs.</p>
                    {config.oauthScopes.map((scope) => <div key={scope} className="break-all">{scope}</div>)}
                  </div>}
                </div>
              )}

              {(deploy.isError || generate.isError) && (
                <div role="alert" data-testid="status-deploy-error" className="mb-4 flex items-start gap-2.5 rounded-lg border border-[#e8c8bb] bg-[#fff1ea] px-3.5 py-3 text-[11px] leading-5 text-[#8b4e3d]">
                  <CircleAlert size={15} className="mt-0.5 shrink-0 text-[#ba5e47]" />
                  <span>{deploy.isError ? 'Deployment did not finish. ' : 'Generation did not finish. '}{(deploy.error || generate.error)?.message || 'Please try again.'}</span>
                </div>
              )}

              {draft ? <SourceReview
                key={draft.reviewToken}
                draft={draft}
                approved={approved}
                onApprovedChange={setApproved}
                onDeploy={approveDeployment}
                onDiscard={discardDraft}
                deploying={deploy.isPending}
                canDeploy={canDeploy}
                expired={expired}
              /> : <button
                type="submit"
                data-testid="button-generate"
                disabled={!canGenerate}
                className="group flex h-[50px] w-full items-center justify-center gap-2.5 rounded-xl bg-[#df785b] px-5 text-[13px] font-bold text-[#fffaf4] shadow-[0_6px_16px_-8px_rgba(178,87,63,.65)] transition duration-200 hover:-translate-y-0.5 hover:bg-[#cd674d] hover:shadow-[0_10px_20px_-10px_rgba(178,87,63,.7)] active:translate-y-0 disabled:translate-y-0 disabled:cursor-not-allowed disabled:bg-[#d5d0c5] disabled:text-[#f8f5ed] disabled:shadow-none"
              >
                {generate.isPending ? <><LoaderCircle size={16} className="animate-spin" />Preparing app & screenshot guide</> : <>Generate for review <ArrowRight size={16} className="transition-transform group-hover:translate-x-1" /></>}
              </button>}
              <p className="mt-3 flex items-center justify-center gap-1.5 text-center text-[10px] text-[#929c93]"><LockKeyhole size={11} /> Tokens and sources stay in memory only. Reloading discards this draft.</p>
              <p className="mt-2 text-center text-[10px] leading-5 text-[#738a78]">Every generated app includes its own step-by-step help banner, real preview screenshots, and Google authorization guidance. Large briefs can take a few minutes.</p>
            </div>
          </form>

          <aside className="space-y-4 lg:sticky lg:top-6">
            {deployment ? (
              <section data-testid="deployment-result" className="rise-in overflow-hidden rounded-[22px] border border-[#b9d0bf] bg-[#f5faf1] shadow-[0_16px_60px_-38px_rgba(30,62,48,.32)]">
                <div className="flex items-center gap-3 border-b border-[#dce8d9] bg-[#e8f2e6] px-5 py-4">
                  <span className="grid h-9 w-9 place-items-center rounded-xl bg-[#d6ead8] text-[#377250]"><CheckCircle2 size={19} /></span>
                  <div><p className="text-[13px] font-bold text-[#2e5e43]">Your app is live</p><p className="text-[10px] text-[#6f8b75]">Ready to open and share</p></div>
                </div>
                <div className="p-5">
                  <p className="mb-2 text-[10px] font-bold uppercase tracking-[.14em] text-[#728d78]">Deployed web app</p>
                  <h3 className="mb-4 font-[Manrope] text-[20px] font-bold leading-tight tracking-[-.04em] text-[#244b36]">{deployment.title}</h3>
                  <a data-testid="link-deployed-app" href={deployment.webAppUrl} target="_blank" rel="noreferrer" className="flex min-h-[47px] items-center justify-between gap-2 rounded-xl bg-[#245c4b] px-4 py-3 text-[12px] font-bold text-[#fffaf1] transition hover:bg-[#194b3c]">
                    Open your app <ArrowUpRight size={16} className="shrink-0" />
                  </a>
                  <p className="mt-2 break-all font-mono text-[9px] leading-4 text-[#738a78]">{deployment.webAppUrl}</p>
                  <button type="button" data-testid="button-copy-deployed-link" onClick={copyLink} className="mt-3 w-full rounded-lg border border-[#d4e1d2] bg-[#fbfdf8] py-2.5 text-[11px] font-semibold text-[#4b6b54] transition hover:bg-[#e9f2e6]">{copied ? 'Link copied' : 'Copy app link'}</button>
                  <a data-testid="link-script-editor" href={deployment.editorUrl} target="_blank" rel="noreferrer" className="mt-3 flex items-center justify-center gap-1.5 text-[10px] font-semibold text-[#66826d] hover:text-[#345d43]">Open in Apps Script editor <ArrowUpRight size={12} /></a>
                </div>
                <button type="button" data-testid="button-new-build" onClick={() => { discardDraft(); setDeployment(null); setToken(null); }} className="flex w-full items-center justify-center gap-2 border-t border-[#dce8d9] py-3 text-[11px] font-semibold text-[#718876] hover:bg-[#ecf4e9]"><Plus size={13} /> Start another build</button>
              </section>
            ) : (
              <section className="overflow-hidden rounded-[22px] border border-[#ded9ce] bg-[#eae7dc]">
                <div className="px-5 pb-3 pt-5">
                  <div className="mb-4 flex items-center justify-between">
                    <div><p className="text-[10px] font-bold uppercase tracking-[.16em] text-[#708074]">A simple path</p><h3 className="mt-1 font-[Manrope] text-[17px] font-bold tracking-[-.04em] text-[#284438]">Idea in. App out.</h3></div>
                    <span className="font-mono text-[10px] text-[#929c90]">NO CODE NEEDED</span>
                  </div>
                  <div className="space-y-0">
                    {[
                      { n: '01', title: 'Share the idea', copy: 'Describe the little tool you wish you had.', icon: <FileUp size={15} />, active: true },
                      { n: '02', title: 'We build it', copy: 'Your brief becomes a working Apps Script.', icon: <Sparkles size={15} />, active: false },
                      { n: '03', title: 'You approve it', copy: 'Inspect the sources, then deploy privately.', icon: <ShieldCheck size={15} />, active: false },
                    ].map((step, index) => (
                      <div key={step.n} className="relative flex gap-3.5 pb-5 last:pb-1">
                        {index < 2 && <span className="absolute left-[15px] top-[32px] h-[calc(100%-20px)] w-px border-l border-dashed border-[#b5b9a9]" />}
                        <span className={`relative z-10 grid h-[31px] w-[31px] shrink-0 place-items-center rounded-full ${step.active ? 'bg-[#245c4b] text-[#fff8ed]' : 'border border-[#d2d3c8] bg-[#f6f4ed] text-[#819083]'}`}>{step.icon}</span>
                        <div className="pt-0.5"><p className="text-[12px] font-bold text-[#385246]">{step.title}</p><p className="mt-1 text-[10px] leading-4 text-[#7b897e]">{step.copy}</p></div>
                        {step.active && <span className="ml-auto pt-2 font-mono text-[9px] uppercase tracking-wider text-[#649078]">You are here</span>}
                      </div>
                    ))}
                  </div>
                </div>
                <div className="mx-5 mb-5 rounded-xl border border-[#d9d9cc] bg-[#f5f2e9] px-3.5 py-3">
                  <div className="flex items-start gap-2.5">
                    <ShieldCheck size={15} className="mt-0.5 shrink-0 text-[#62846d]" />
                    <p className="text-[10px] leading-[1.6] text-[#758477]"><strong className="font-semibold text-[#526c59]">It lives in your Google account.</strong> You own the script and control who can access your app.</p>
                  </div>
                </div>
              </section>
            )}

            <section className="rounded-[18px] border border-[#ded9ce] bg-[#fbf9f3] px-4 py-3.5">
              <div className="flex items-center gap-2.5">
                <span className="grid h-7 w-7 place-items-center rounded-lg bg-[#edf0e8] text-[#6b8372]"><ShieldCheck size={14} /></span>
                <div className="flex-1"><p className="text-[11px] font-bold text-[#486052]">Private by design</p><p className="mt-0.5 text-[10px] text-[#929c93]">Extracted file contents are sent to Claude to build your app. Uploads are not retained.</p></div>
                {healthQuery.isError ? <button type="button" data-testid="button-retry-health" onClick={() => healthQuery.refetch()} aria-label="Retry service status" className="rounded-md p-1.5 text-[#879389] hover:bg-[#eef0e8]"><RefreshCw size={13} /></button> : <span className="font-mono text-[9px] text-[#96a097]">{healthQuery.data?.status || 'Ready'}</span>}
              </div>
            </section>
          </aside>
        </div>
        <footer className="mt-10 flex flex-col items-center justify-between gap-2 border-t border-[#18392f]/10 pt-5 text-[10px] text-[#8b978e] sm:flex-row">
          <Mark />
          <span>Small ideas deserve real tools.</span>
        </footer>
      </div>
    </main>
  );
}

function Router() {
  return (
    <RoutedErrorBoundary>
      <Switch>
        <Route path="/" component={Home} />
        <Route component={NotFound} />
      </Switch>
    </RoutedErrorBoundary>
  );
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
          <Router />
        </WouterRouter>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
