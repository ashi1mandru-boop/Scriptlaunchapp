import { useId, useState } from 'react';
import type { AppsScriptDraft } from '@workspace/api-client-react';
import { ArrowRight, ChevronDown, CircleAlert, Clock, FileText, LoaderCircle, ShieldCheck, Trash2 } from 'lucide-react';

interface SourceReviewProps {
  draft: AppsScriptDraft;
  approved: boolean;
  onApprovedChange: (value: boolean) => void;
  onDeploy: () => void;
  onDiscard: () => void;
  deploying: boolean;
  canDeploy: boolean;
  expired: boolean;
}

function formatExpiry(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function SourceReview({ draft, approved, onApprovedChange, onDeploy, onDiscard, deploying, canDeploy, expired }: SourceReviewProps) {
  const editableSheet = draft.files.some(file => file.name === 'ScriptLaunchData' && /\brole:\s*["']writer["']/.test(file.source));
  const publicDemo = draft.files.some(file => {
    if (file.name !== 'appsscript' || file.type !== 'JSON') return false;
    try { const manifest = JSON.parse(file.source); return manifest.webapp?.access === 'ANYONE_ANONYMOUS' && manifest.webapp?.executeAs === 'USER_DEPLOYING'; } catch { return false; }
  });
  const [showSource, setShowSource] = useState(false);
  const panelId = useId();
  const enabled = canDeploy && approved && !expired && !deploying;

  return (
    <section data-testid="source-review" aria-labelledby={`${panelId}-title`} className="rounded-xl border border-[#e4e0d6] bg-[#fffdf8] p-4 sm:p-5">
      <p className="text-[10px] font-bold uppercase tracking-[.16em] text-[#708074]">Review before deploy</p>
      <h3 id={`${panelId}-title`} className="mt-1 break-words font-[Manrope] text-[18px] font-bold tracking-[-.04em] text-[#244237]">{draft.title}</h3>
      <p className="mt-2 text-[12px] leading-5 text-[#62766c]">
        {draft.projectId && draft.version ? `These sources are saved as version ${draft.version} of this project. This review approval is temporary and separate: nothing has been created or changed in Google yet, and it deploys only if you approve it below.` : 'This review is temporary. Nothing has been created in Google yet. It deploys to your account only if you approve it below.'}
        {publicDemo ? ' This is a public demo: anyone can use it without Google sign-in, running with your Google permissions. ' + (editableSheet ? 'New sheets use Anyone with the link → Editor. Anyone with the sheet link can view, edit or delete records. You remain the owner; existing sheets keep their current sharing. ' : 'Anyone with the sheet link can view all saved records. ') + 'Use demo data only; do not enter sensitive information.' : ' This version is owner-only, executing as the accessing user. Existing private projects are not automatically made public.'}
      </p>

      {draft.inputProcessing && (
        <details data-testid="input-processing-review" className="mt-4 rounded-lg border border-[#e1ddd2] bg-[#f8f6ef] p-3.5">
          <summary className="cursor-pointer text-[12px] font-semibold text-[#385246]">
            {draft.inputProcessing.confirmed ? 'View your confirmed requirements' : draft.inputProcessing.condensed ? 'Long brief condensed — review the requirements used' : 'View the requirements used for generation'}
          </summary>
          <p className="mt-2 text-[11px] leading-5 text-[#62766c]">
            Original brief: {draft.inputProcessing.originalCharacters.toLocaleString()} characters.
            {' '}Conservative input-token bound: {draft.inputProcessing.inputTokenUpperBound.toLocaleString()} / {draft.inputProcessing.inputTokenBudget.toLocaleString()}.
            {' '}This is a UTF-8-based safety bound, not an exact token count. Condensation can change wording; check that every important requirement is retained before approving.
          </p>
          {draft.inputProcessing.confirmed && <p className="mt-2 text-[11px] leading-5 text-[#456654]">These are the exact requirements you confirmed before generation. They and the original brief are signed with this source bundle.</p>}
          <pre className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap break-words text-[11px] leading-5 text-[#334e42]">{draft.inputProcessing.preparedDescription}</pre>
          {draft.inputProcessing.originalDescription !== undefined && <details className="mt-3">
            <summary className="cursor-pointer text-[11px] font-semibold text-[#456654]">Compare with original brief</summary>
            <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words text-[11px] leading-5 text-[#334e42]">{draft.inputProcessing.originalDescription}</pre>
          </details>}
        </details>
      )}
      {draft.helpGuide && (
        <div data-testid="help-guide-summary" className="mt-3 rounded-lg bg-[#edf3ed] p-3 text-[11px] leading-5 text-[#385246]">
          Included in this app: {draft.helpGuide.stepCount}-step popup help guide with {draft.helpGuide.screenshotCount} real screenshots and {publicDemo ? 'one-time owner setup instructions' : 'Google authorization instructions'}.
          {' '}Images were captured in an isolated local preview, without live Google data or account credentials. They are embedded in the reviewed source bundle, not uploaded publicly.
        </div>
      )}

      <div className={`mt-3 flex items-start gap-2 text-[11px] leading-5 ${expired ? 'text-[#b95545]' : 'text-[#7b897e]'}`} role={expired ? 'alert' : undefined}>
        <Clock size={13} className="mt-1 shrink-0" />
        <span>{expired ? `This draft expired at ${formatExpiry(draft.expiresAt)}. Reopen the saved version with Review this version, or generate a new one.` : `Expires ${formatExpiry(draft.expiresAt)}. After that it cannot be deployed. Reloading or discarding clears this approval, not saved versions.`}</span>
      </div>

      {draft.preparation && (
        <div data-testid="prepared-brief" className="mt-4 rounded-lg border border-[#dce2d8] bg-[#f4f5ee] p-3.5">
          <p className="text-[11px] font-bold text-[#385246]">Automatic input preparation</p>
          <p className="mt-1 text-[11px] leading-5 text-[#62766c]">
            ~{draft.preparation.originalEstimatedTokens.toLocaleString()} → ~{draft.preparation.preparedEstimatedTokens.toLocaleString()} estimated input tokens.
            {' '}{draft.preparation.preparedBytes.toLocaleString()} / {draft.preparation.byteBudget.toLocaleString()} UTF-8 bytes.
          </p>
          <p className="mt-1 text-[10px] leading-4 text-[#7b897e]">
            Token counts are estimates, not exact billing counts. Code output has a separate {draft.preparation.outputTokensPerResponse.toLocaleString()}-token limit per response. Check the brief and sources against your requirements before approving.
          </p>
          <details className="mt-2">
            <summary className="cursor-pointer text-[11px] font-semibold text-[#456654]">Inspect prepared brief</summary>
            <pre tabIndex={0} aria-label="Prepared project brief" className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-[#fffdf8] p-3 text-[11px] leading-5 text-[#2f4a3e]">{draft.preparation.brief}</pre>
          </details>
        </div>
      )}

      <div className="mt-4 rounded-lg bg-[#f1f1e9] p-3.5">
        <p className="flex items-center gap-1.5 text-[11px] font-bold text-[#385246]"><ShieldCheck size={13} /> Likely Google services used</p>
        {draft.capabilities.length > 0 ? (
          <ul className="mt-2 space-y-1.5">
            {draft.capabilities.map((capability, index) => (
              <li key={`${capability.service}-${index}`} className="text-[11px] leading-5 text-[#62766c]">
                <span className="font-semibold text-[#385246]">{capability.service}</span>: {capability.description}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-[11px] leading-5 text-[#62766c]">No Google services were detected.</p>
        )}
        <p className="mt-2.5 text-[10px] leading-4 text-[#7b897e]">
          Detection is heuristic and is not a security audit; it may miss things. Google may also ask you to authorize additional access when the app first runs.
        </p>
      </div>

      <div className="mt-4">
        <button
          type="button"
          data-testid="button-toggle-source"
          aria-expanded={showSource}
          aria-controls={panelId}
          onClick={() => setShowSource((open) => !open)}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#dce2d8] bg-white px-3 text-[11px] font-semibold text-[#456654] hover:bg-[#f4f5ee] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#4a8a70]"
        >
          <FileText size={13} /> {showSource ? 'Hide' : 'Inspect'} source ({draft.files.length} files)
          <ChevronDown size={12} className={`transition-transform ${showSource ? 'rotate-180' : ''}`} />
        </button>
        <p className="mt-1.5 text-[10px] text-[#929c93]">Optional. You can approve without opening the files.</p>
        <div id={panelId} hidden={!showSource} className="mt-3 space-y-3">
          {draft.files.map((file) => (
            <div key={file.name} data-testid={`source-file-${file.name}`} className="overflow-hidden rounded-lg border border-[#e1ddd2]">
              <div className="flex items-center justify-between gap-3 border-b border-[#e1ddd2] bg-[#f1efe6] px-3 py-2">
                <span className="min-w-0 break-all font-mono text-[11px] font-medium text-[#405c4d]">{file.name}</span>
                <span className="shrink-0 font-mono text-[9px] text-[#929c93]">{file.type}</span>
              </div>
              <pre tabIndex={0} aria-label={`Source of ${file.name}`} className="max-h-80 overflow-auto bg-[#fbf9f3] p-3 font-mono text-[11px] leading-5 text-[#2f4a3e] whitespace-pre">{file.source}</pre>
            </div>
          ))}
        </div>
      </div>

      <label htmlFor="approve-sources" className="mt-5 flex cursor-pointer items-start gap-3 rounded-lg border border-[#e1ddd2] bg-[#f8f6ef] p-3.5">
        <input
          id="approve-sources"
          type="checkbox"
          data-testid="input-approve-sources"
          checked={approved}
          disabled={expired || deploying}
          onChange={(event) => onApprovedChange(event.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0 accent-[#245c4b]"
        />
        <span className="text-[12px] leading-5 text-[#334e42]">I understand this is generated code and I approve deploying exactly these files to my Google account.</span>
      </label>

      {!enabled && !deploying && !expired && !approved && (
        <p className="mt-2 flex items-center gap-1.5 text-[10px] text-[#8b9990]"><CircleAlert size={11} /> Approve the sources to enable deployment.</p>
      )}

      <div className="mt-4 flex flex-col gap-2.5 sm:flex-row">
        <button
          type="button"
          data-testid="button-approve-deploy"
          disabled={!enabled}
          onClick={onDeploy}
          className="flex h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#df785b] px-5 text-[13px] font-bold text-[#fffaf4] transition hover:bg-[#cd674d] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#245c4b] disabled:cursor-not-allowed disabled:bg-[#d5d0c5] disabled:text-[#f8f5ed]"
        >
          {deploying ? <><LoaderCircle size={16} className="animate-spin" /> Deploying</> : <>Approve & deploy <ArrowRight size={16} /></>}
        </button>
        <button
          type="button"
          data-testid="button-discard-sources"
          disabled={deploying}
          onClick={onDiscard}
          className="inline-flex h-[48px] items-center justify-center gap-2 rounded-xl border border-[#dcd8ce] bg-white px-4 text-[12px] font-semibold text-[#7a5446] hover:bg-[#f9e8df] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#245c4b] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Trash2 size={14} />{draft.version ? 'Close review' : 'Discard draft'}
        </button>
      </div>
    </section>
  );
}

export default SourceReview;
