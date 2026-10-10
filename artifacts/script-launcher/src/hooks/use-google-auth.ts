import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppsScriptConfig } from '@workspace/api-client-react';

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

/** Token lives only in React memory. Never persisted. */
export function useGoogleAuth(config: AppsScriptConfig | undefined, onTokenChange: (token: string | null) => void) {
  const [token, setTokenState] = useState<string | null>(null);
  const [authMessage, setAuthMessage] = useState('');
  const [oauthLoading, setOauthLoading] = useState(false);
  const client = useRef<{ requestAccessToken: (options?: { prompt?: string }) => void } | null>(null);
  const changeRef = useRef(onTokenChange);
  changeRef.current = onTokenChange;
  const mounted = useRef(true);

  const setToken = useCallback((next: string | null) => {
    setTokenState(next);
    changeRef.current(next);
  }, []);

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const clientId = config?.googleClientId;
  const scopes = config?.oauthScopes.join(' ') ?? '';

  useEffect(() => {
    if (!clientId) return;
    function init() {
      if (!mounted.current || !clientId || !window.google?.accounts?.oauth2) return;
      client.current = window.google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: scopes,
        callback: (response) => {
          if (!mounted.current) return;
          setOauthLoading(false);
          if (response.access_token) { setToken(response.access_token); setAuthMessage(''); }
          else setAuthMessage(response.error_description || response.error || 'Google authorization was not completed.');
        },
        error_callback: (error) => {
          if (!mounted.current) return;
          setOauthLoading(false);
          setAuthMessage(error.message || 'Google authorization could not be opened.');
        },
      });
    }
    if (window.google?.accounts?.oauth2) { init(); return; }
    let script = document.querySelector<HTMLScriptElement>('script[data-google-identity]');
    if (!script) {
      script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.dataset.googleIdentity = 'true';
      script.onerror = () => setAuthMessage('Google authorization could not load. Check your connection and try again.');
      document.head.appendChild(script);
    }
    script.addEventListener('load', init);
    const s = script;
    return () => s.removeEventListener('load', init);
  }, [clientId, scopes, setToken]);

  const connect = useCallback(() => {
    setAuthMessage('');
    if (!client.current) { setAuthMessage('Google authorization is still getting ready. Please try again in a moment.'); return; }
    setOauthLoading(true);
    client.current.requestAccessToken({ prompt: 'consent' });
  }, []);

  return { token, setToken, authMessage, setAuthMessage, oauthLoading, connect };
}
