import { useEffect, useRef, useState } from 'react';
import { Mic, Square } from 'lucide-react';
import { appendDictation, readDictation, type SpeechEvent } from '@/lib/voice-input';
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onresult: ((event: SpeechEvent) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};

export default function VoiceInstructions({ value, onChange, disabled, maxLength, onActiveChange }: {
  value: string; onChange: (value: string) => void; disabled: boolean; maxLength: number;
  onActiveChange: (active: boolean) => void;
}) {
  const [state, setState] = useState<'idle' | 'starting' | 'listening' | 'stopping'>('idle');
  const [interim, setInterim] = useState('');
  const [error, setError] = useState('');
  const [permissionHelp, setPermissionHelp] = useState(false);
  const [checkingPermission, setCheckingPermission] = useState(false);
  const [permissionNotice, setPermissionNotice] = useState('');
  const permissionAttempt = useRef(0);
  const [language, setLanguage] = useState(() => navigator.language || 'en-IN');
  const recognition = useRef<Recognition | null>(null);
  const expectedValue = useRef(value);
  const latest = useRef({ value, onChange, disabled, maxLength });
  latest.current = { value, onChange, disabled, maxLength };
  const browser = window as SpeechWindow;
  const Constructor = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
  const supported = !!Constructor && window.isSecureContext;
  const active = state !== 'idle';

  function cancel() {
    permissionAttempt.current++;
    const instance = recognition.current;
    recognition.current = null;
    if (instance) {
      instance.onstart = instance.onend = instance.onerror = instance.onresult = null;
      instance.abort();
    }
  }
  useEffect(() => () => cancel(), []);
  useEffect(() => {
    onActiveChange(active);
    return () => onActiveChange(false);
  }, [active, onActiveChange]);
  useEffect(() => {
    const pause = () => {
      if (document.visibilityState === 'hidden' && recognition.current) {
        cancel(); setState('idle'); setInterim('');
      }
    };
    document.addEventListener('visibilitychange', pause);
    return () => document.removeEventListener('visibilitychange', pause);
  }, []);
  useEffect(() => {
    // Editing, switching inputs or starting generation must stop the microphone.
    if (disabled || value !== expectedValue.current) {
      cancel();
      setCheckingPermission(false);
      setState('idle');
      setInterim('');
    }
    expectedValue.current = value;
  }, [disabled, value]);

  async function enableMicrophone() {
    if (disabled || checkingPermission) return;
    const attempt = ++permissionAttempt.current;
    setCheckingPermission(true); setError(''); setPermissionNotice('');
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('unavailable');
      // Ask for permission separately, then release the device before speech
      // recognition starts. The next tap preserves mobile user activation.
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach(track => track.stop());
      if (attempt !== permissionAttempt.current) return;
      setPermissionNotice('Microphone access is allowed. Now tap Voice instructions. Speech-service permission may still be required.');
    } catch {
      if (attempt !== permissionAttempt.current) return;
      setError('The browser still blocks microphone access. Follow the steps below, or use your keyboard’s microphone.');
    } finally {
      if (attempt === permissionAttempt.current) setCheckingPermission(false);
    }
  }

  function start() {
    if (!Constructor || !supported || disabled || recognition.current) return;
    setError(''); setInterim(''); setState('starting');
    expectedValue.current = latest.current.value;
    const instance = new Constructor();
    recognition.current = instance;
    const committed = new Set<number>();
    instance.lang = language;
    // Android browsers often end recognition after one utterance. Do not
    // force continuous restarts or repeated permission prompts on phones.
    instance.continuous = !window.matchMedia('(pointer: coarse)').matches;
    instance.interimResults = true;
    instance.onstart = () => { if (recognition.current === instance) setState('listening'); };
    instance.onresult = event => {
      if (recognition.current !== instance || latest.current.disabled) return;
      if (latest.current.value !== expectedValue.current) {
        cancel(); setState('idle'); setInterim('');
        return;
      }
      const text = readDictation(event, committed);
      setInterim(text.interim);
      if (!text.final) return;
      const next = appendDictation(latest.current.value, text.final, latest.current.maxLength);
      if (next === null) {
        setError('The description limit was reached. Shorten the text before adding more voice instructions.');
        cancel(); setState('idle'); setInterim('');
        return;
      }
      expectedValue.current = next;
      latest.current.value = next;
      latest.current.onChange(next);
    };
    instance.onerror = event => {
      if (recognition.current !== instance) return;
      const messages: Record<string, string> = {
        'not-allowed': 'Microphone access was blocked. Allow it in your browser’s site settings. In a preview, try opening the app in a separate tab.',
        'service-not-allowed': 'Voice input is blocked here. Open the app in a separate browser tab and allow microphone access.',
        'audio-capture': 'No microphone is available. Check your microphone connection and browser settings.',
        'no-speech': 'No speech was detected. Tap Voice instructions and try again.',
        network: 'The browser’s speech service could not connect. Check your connection and try again.',
        'language-not-supported': 'This speech language is not supported by your browser. Choose another language.',
      };
      if (event.error !== 'aborted') setError(messages[event.error] ?? 'Voice input stopped. You can try again or type your instructions.');
      if (['not-allowed', 'service-not-allowed', 'audio-capture'].includes(event.error)) setPermissionHelp(true);
      cancel(); setState('idle'); setInterim('');
    };
    instance.onend = () => {
      if (recognition.current !== instance) return;
      recognition.current = null;
      setState('idle'); setInterim('');
    };
    try { instance.start(); }
    catch { cancel(); setState('idle'); setError('Voice input could not start. Try opening the app in a separate browser tab.'); }
  }

  function stop() {
    if (!recognition.current) return;
    if (state === 'starting') { cancel(); setState('idle'); setInterim(''); return; }
    setState('stopping');
    // stop(), unlike abort(), allows the last spoken result to be finalized.
    try { recognition.current.stop(); }
    catch { cancel(); setState('idle'); setInterim(''); }
  }

  return (
    <div className="mt-2 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" data-testid="button-voice-instructions" disabled={disabled || checkingPermission || !supported || state === 'stopping'}
          aria-pressed={active} onClick={active ? stop : start}
          className={`inline-flex min-h-10 items-center gap-2 rounded-lg border px-3 text-[12px] font-bold disabled:opacity-50 ${active ? 'border-[#bf7660] bg-[#fff1ea] text-[#8b4e3d]' : 'border-[#cbd9cc] bg-[#edf3eb] text-[#245c4b] hover:bg-[#e0ecdf]'}`}>
          {active ? <Square size={15} aria-hidden="true" /> : <Mic size={15} aria-hidden="true" />}
          {state === 'starting' ? 'Cancel microphone' : state === 'stopping' ? 'Finishing…' : active ? 'Stop listening' : 'Voice instructions'}
        </button>
        <select aria-label="Voice input language" value={language} disabled={disabled || active || !supported}
          onChange={event => setLanguage(event.target.value)}
          className="min-h-10 max-w-full rounded-lg border border-[#dcd8ce] bg-[#fffdf8] px-2 text-[12px] text-[#334e42] disabled:opacity-50">
          {!['en-IN', 'en-US', 'hi-IN', 'te-IN', 'ta-IN'].includes(language) && <option value={language}>Browser language ({language})</option>}
          <option value="en-IN">English (India)</option><option value="en-US">English (US)</option>
          <option value="hi-IN">हिन्दी</option><option value="te-IN">తెలుగు</option><option value="ta-IN">தமிழ்</option>
        </select>
      </div>
      <p role="status" aria-live="polite" className="text-[11px] leading-5 text-[#75867b]">
        {!supported ? 'Voice input is unavailable in this browser. Try Chrome in a separate tab, or use your keyboard’s microphone.'
          : state === 'starting' ? 'Allow microphone access when your browser asks.'
          : active ? (interim ? `Hearing: ${interim}` : 'Listening… Speak your instructions, then stop to review the text.')
          : 'Dictation adds to your text; it never starts generation. Your browser may send audio to its speech service. No ScriptLaunch AI quota is used.'}
      </p>
      {error && <p role="alert" className="text-[11px] leading-5 text-[#a34d39]">{error}</p>}
      {!permissionHelp && supported && <button type="button" onClick={() => setPermissionHelp(true)}
        className="min-h-9 text-[11px] font-bold text-[#245c4b] underline">Microphone help</button>}
      {disabled && <p className="text-[11px] text-[#75867b]">Voice editing is paused while the app is working. Your instructions are preserved.</p>}
      {(permissionHelp || !supported) && (
        <div className="space-y-2 rounded-lg border border-[#dcd8ce] bg-[#fffdf8] p-3 text-[12px] leading-5 text-[#334e42]">
          <p className="font-bold">Enable voice on your phone</p>
          <ol className="list-decimal space-y-1 pl-4">
            <li>In Chrome, open ⋮ → Settings → Site settings → Microphone. Allow access for this website.</li>
            <li>In your phone’s Settings → Apps → Chrome → Permissions, allow Microphone.</li>
            <li>If this page is embedded in a preview, open it in its own tab. Then return here and check access.</li>
          </ol>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={disabled || checkingPermission || active} onClick={() => void enableMicrophone()}
              className="min-h-11 rounded-lg border border-[#cbd9cc] px-3 font-bold disabled:opacity-50">
              {checkingPermission ? 'Waiting for permission…' : 'Check microphone access'}
            </button>
            {window.self !== window.top && <a href={window.location.href} target="_blank" rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center rounded-lg border border-[#cbd9cc] px-3 font-bold">Open app in new tab</a>}
            <button type="button" disabled={disabled} onClick={() => document.getElementById('project-description')?.focus()}
              className="min-h-11 rounded-lg border border-[#cbd9cc] px-3 font-bold disabled:opacity-50">Use keyboard microphone</button>
          </div>
          <p>For keyboard dictation, tap the microphone on your phone’s keyboard after focusing the text box. This does not use ScriptLaunch AI credits.</p>
          {permissionNotice && <p role="status">{permissionNotice}</p>}
        </div>
      )}
    </div>
  );
}
