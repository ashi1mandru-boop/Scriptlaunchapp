import { useEffect, useRef, useState } from 'react';
import { getGetAppsScriptJobQueryKey, useGetAppsScriptJob } from '@workspace/api-client-react';
import type { AppsScriptJob } from '@workspace/api-client-react';
import { toast } from '@/hooks/use-toast';

function remembered(key: string): string[] {
  try { return JSON.parse(sessionStorage.getItem(key) ?? '[]'); } catch { return []; }
}
function remember(key: string, id: string) {
  try { sessionStorage.setItem(key, JSON.stringify([...new Set([...remembered(key), id])].slice(-50))); } catch { /* In-app status does not require storage. */ }
}

export function isDefinitiveJobStartFailure(error: unknown) {
  if (!error || typeof error !== 'object' || !('status' in error)) return false;
  const status = Number(error.status);
  if (status >= 400 && status < 500) return status !== 409;
  const data = 'data' in error ? error.data : null;
  // The job API acknowledges accepted work with 202. A structured rejection is
  // actionable; a transport failure or gateway HTML says nothing about the job.
  return status >= 500 && !!data && typeof data === 'object' && 'error' in data && typeof data.error === 'string';
}

export function useGenerationTracker(options: {
  token: string | null;
  epoch: number;
  onCompleted: (job: AppsScriptJob) => void;
  onUnauthorized: () => void;
}) {
  const [job, setJob] = useState<AppsScriptJob | null>(null);
  const [jobId, setJobId] = useState<string | undefined>();
  const [recovering, setRecovering] = useState(false);
  const [startMessage, setStartMessage] = useState('');
  const [notificationsEnabled, setNotificationsEnabled] = useState(() => 'Notification' in window && Notification.permission === 'granted');
  const requested = useRef<{ id: string; at: number } | null>(null);
  const handled = useRef(new Set<string>());
  const missingSince = useRef<number | null>(null);
  const dismissed = useRef(new Set(remembered('scriptlaunch-dismissed-jobs')));
  const completeRef = useRef(options.onCompleted);
  const unauthorizedRef = useRef(options.onUnauthorized);
  const epochRef = useRef(options.epoch);
  const tokenRef = useRef(options.token);
  epochRef.current = options.epoch;
  tokenRef.current = options.token;
  completeRef.current = options.onCompleted;
  unauthorizedRef.current = options.onUnauthorized;
  const originalTitle = useRef(document.title);
  const params = jobId ? { jobId } : undefined;
  const status = useGetAppsScriptJob(params, {
    query: {
      queryKey: ['project-scoped', options.epoch, ...getGetAppsScriptJobQueryKey(params)],
      enabled: !!options.token,
      retry: false,
      refetchInterval: query => recovering || job?.state === 'running' || query.state.data?.job?.state === 'running' ? 2500 : query.state.data?.job ? false : 10000,
      refetchIntervalInBackground: true,
      refetchOnWindowFocus: true,
      staleTime: 0,
    },
    request: { headers: options.token ? { Authorization: `Bearer ${options.token}` } : undefined },
  });
  const refetchRef = useRef(status.refetch);
  refetchRef.current = status.refetch;

  useEffect(() => {
    setJob(null); setJobId(undefined); setRecovering(false); setStartMessage('');
    requested.current = null;
    handled.current.clear();
    missingSince.current = null;
  }, [options.epoch]);

  function acceptJob(next: AppsScriptJob) {
    if (!tokenRef.current || options.epoch !== epochRef.current) return;
    if (dismissed.current.has(next.id)) return;
    setJob(next);
    missingSince.current = null;
    setJobId(next.id);
    setRecovering(false);
    setStartMessage('');
    requested.current = null;
    if (next.state === 'completed' && (next.draft || next.prepared) && !handled.current.has(next.id)) {
      handled.current.add(next.id);
      completeRef.current(next);
      if (!remembered('scriptlaunch-notified-jobs').includes(next.id)) {
        remember('scriptlaunch-notified-jobs', next.id);
        toast({ title: next.kind === 'generation' ? 'Your project is ready for review' : 'Your requirements are ready', description: next.message, duration: 12000 });
        if ('Notification' in window && Notification.permission === 'granted') {
          try {
            const notification = new Notification(next.kind === 'generation' ? 'Your project is ready for review' : 'Your requirements are ready', {
              body: next.message, tag: next.id,
            });
            notification.onclick = () => { window.focus(); notification.close(); };
          } catch {
            // Android Chrome requires notifications to be sent by a service
            // worker. This worker does not cache pages, tokens, or project data.
            if ('serviceWorker' in navigator) {
              void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}generation-notifications.js`)
                .then(() => navigator.serviceWorker.ready)
                .then(registration => registration.showNotification(next.kind === 'generation' ? 'Your project is ready for review' : 'Your requirements are ready', {
                  body: next.message, tag: next.id,
                })).catch(() => { /* The persistent in-app notification remains available. */ });
            }
          }
        }
      }
    }
  }

  useEffect(() => {
    const next = status.data?.job;
    if (next) {
      if (requested.current && next.id !== requested.current.id && next.state !== 'running' && Date.parse(next.startedAt) < requested.current.at) return;
      acceptJob(next);
    } else if (status.isSuccess && job?.state === 'running' && !recovering) {
      missingSince.current ??= Date.now();
      if (Date.now() - missingSince.current >= 30000) {
        setJob({ ...job, state: 'failed', stage: 'interrupted',
          message: 'The server no longer has this generation status. Refresh projects to check for a saved result before trying again.' });
      }
    }
  }, [status.dataUpdatedAt]);

  useEffect(() => {
    if (status.error && typeof status.error === 'object' && 'status' in status.error && status.error.status === 401) unauthorizedRef.current();
  }, [status.error]);

  useEffect(() => {
    if (!recovering) return;
    const timer = window.setTimeout(() => {
      if (requested.current) {
        setRecovering(false);
        setStartMessage('Could not confirm that generation started. Your brief is unchanged. Refresh projects to check its status before trying again.');
      }
    }, 30000);
    return () => window.clearTimeout(timer);
  }, [recovering]);

  useEffect(() => {
    document.title = job?.state === 'running' ? 'Generating… · ScriptLaunch'
      : job?.state === 'completed' ? 'Ready for review · ScriptLaunch' : originalTitle.current;
    return () => { document.title = originalTitle.current; };
  }, [job?.state]);

  return {
    job, startMessage,
    busy: recovering || job?.state === 'running',
    connecting: recovering || (!!options.token && status.isLoading),
    connectionLost: status.isError,
    notificationsEnabled,
    refresh: () => refetchRef.current(),
    acceptJob,
    start: (resumeId?: string) => {
      const id = resumeId ?? crypto.randomUUID();
      dismissed.current.delete(id);
      requested.current = { id, at: Date.now() };
      setJobId(id);
      setRecovering(true); setStartMessage(''); setJob(null);
      return id;
    },
    startFailed: (error: unknown) => {
      // A definitive validation/auth/limit error did not start work. A dropped
      // connection or unstructured gateway error is ambiguous: never resubmit.
      if (isDefinitiveJobStartFailure(error)) {
        setRecovering(false); requested.current = null;
        return false;
      }
      void refetchRef.current();
      return true;
    },
    dismiss: () => {
      if (job?.state === 'running') return;
      if (job) { dismissed.current.add(job.id); remember('scriptlaunch-dismissed-jobs', job.id); }
      setJob(null); setJobId(undefined); setStartMessage('');
    },
    enableNotifications: async () => {
      if (!('Notification' in window)) {
        setStartMessage('This browser does not support system notifications. Completion will still appear here.');
        return;
      }
      try {
        const permission = await Notification.requestPermission();
        setNotificationsEnabled(permission === 'granted');
        if (permission !== 'granted') setStartMessage('Browser notifications are off. Completion will still appear here.');
      } catch { setStartMessage('System notifications are unavailable. Completion will still appear here.'); }
    },
  };
}
