import { useId, useState } from 'react';
import type { AppsScriptPreparedRequirements } from '@workspace/api-client-react';
import { ArrowRight, ChevronDown, CircleAlert, Clock, LoaderCircle, Undo2 } from 'lucide-react';

interface RequirementsReviewProps {
  prepared: AppsScriptPreparedRequirements;
  description: string;
  onDescriptionChange: (value: string) => void;
  onGenerate: () => void;
  onDiscard: () => void;
  busy: boolean;
  expired: boolean;
  canGenerate: boolean;
}

const MAX_CHARACTERS = 200000;
const MIN_CHARACTERS = 10;

function formatExpiry(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function RequirementsReview({ prepared, description, onDescriptionChange, onGenerate, onDiscard, busy, expired, canGenerate }: RequirementsReviewProps) {
  const [showOriginal, setShowOriginal] = useState(false);
  const id = useId();
  const budget = prepared.inputProcessing.inputTokenBudget;
  const used = prepared.fixedTokenUpperBound + new TextEncoder().encode(description).length;
  const remaining = budget - used;
  const over = used > budget;
  const trimmedLength = description.trim().length;
  const tooShort = trimmedLength < MIN_CHARACTERS;
  const tooLong = description.length > MAX_CHARACTERS;
  const enabled = !tooShort && !tooLong && !over && !expired && !busy && canGenerate;
  const percent = Math.min(100, Math.max(0, (used / budget) * 100));

  let hint = '';
  if (expired) hint = 'These requirements expired. Go back to the original brief and prepare them again.';
  else if (tooShort) hint = `Add at least ${MIN_CHARACTERS} characters to continue.`;
  else if (tooLong) hint = `Shorten the requirements to ${MAX_CHARACTERS.toLocaleString()} characters or fewer.`;
  else if (over) hint = `Remove at least ${Math.abs(remaining).toLocaleString()} UTF-8 bytes of text to fit the safety bound.`;
  else if (!canGenerate && !busy) hint = 'Reconnect Google above before confirming. Your edits are still here.';

  return (
    <section data-testid="requirements-review" aria-labelledby={`${id}-title`} className="rounded-xl border border-[#e4e0d6] bg-[#fffdf8] p-4 sm:p-5">
      <p className="text-[10px] font-bold uppercase tracking-[.16em] text-[#708074]">Confirm requirements</p>
      <h3 id={`${id}-title`} className="mt-1 font-[Manrope] text-[18px] font-bold tracking-[-.04em] text-[#244237]">Check the brief before we build</h3>
      <p className="mt-2 text-[12px] leading-5 text-[#62766c]">
        {prepared.inputProcessing.condensed ? 'Your brief was condensed to fit the model budget. ' : 'Your brief fits the model budget. '}
        Condensation can omit details. Check roles, exact values (names, limits, labels, formulas) and workflows, and edit anything that is missing or wrong.
        Your edits are not condensed again; they are used exactly as written.
      </p>

      <div className="mt-4">
        <button
          type="button"
          data-testid="button-toggle-original"
          aria-expanded={showOriginal}
          aria-controls={`${id}-original`}
          onClick={() => setShowOriginal((open) => !open)}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#dce2d8] bg-white px-3 text-[11px] font-semibold text-[#456654] hover:bg-[#f4f5ee] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#4a8a70]"
        >
          {showOriginal ? 'Hide' : 'View'} original brief ({prepared.originalDescription.length.toLocaleString()} characters)
          <ChevronDown size={12} className={`transition-transform ${showOriginal ? 'rotate-180' : ''}`} />
        </button>
        <div id={`${id}-original`} hidden={!showOriginal} className="mt-2">
          <pre data-testid="text-original-description" tabIndex={0} aria-label="Original brief (read-only)" className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[#e1ddd2] bg-[#f8f6ef] p-3 text-[11px] leading-5 text-[#334e42]">{prepared.originalDescription}</pre>
        </div>
      </div>

      <div className="mt-4">
        <label htmlFor={`${id}-description`} className="mb-2 block text-[12px] font-bold text-[#334e42]">Requirements used for generation</label>
        <textarea
          id={`${id}-description`}
          data-testid="input-confirmed-description"
          value={description}
          onChange={(event) => onDescriptionChange(event.target.value)}
          disabled={busy || expired}
          rows={10}
          aria-invalid={tooShort || tooLong || over}
          className="w-full resize-y rounded-xl border border-[#dcd8ce] bg-[#fffdf8] px-4 py-3.5 text-[13px] leading-6 text-[#244237] outline-none transition focus:border-[#4a8a70] focus:ring-4 focus:ring-[#4a8a70]/10 disabled:opacity-60"
        />
        <div className="mt-2 flex items-center justify-between gap-4 text-[11px]">
          <span className="text-[#8b9990]">Editable. This text replaces the condensed brief.</span>
          <span className={`shrink-0 font-mono ${tooLong ? 'text-[#bc624d]' : 'text-[#a0a89f]'}`}>{description.length.toLocaleString()} / {MAX_CHARACTERS.toLocaleString()}</span>
        </div>
      </div>

      <div data-testid="status-requirements-budget" role="status" className={`mt-4 rounded-lg border p-3.5 ${over ? 'border-[#e8c8bb] bg-[#fff1ea]' : 'border-[#dce2d8] bg-[#f4f5ee]'}`}>
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-[11px] font-bold text-[#385246]">Conservative UTF-8 token upper bound</p>
          <p className={`font-mono text-[11px] ${over ? 'font-semibold text-[#b95545]' : 'text-[#456654]'}`}>{used.toLocaleString()} / {budget.toLocaleString()}</p>
        </div>
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#e4e0d6]" aria-hidden="true">
          <div className={`h-full origin-left rounded-full transition-transform ${over ? 'bg-[#c45b4c]' : 'bg-[#44856d]'}`} style={{ transform: `scaleX(${percent / 100})` }} />
        </div>
        <p className="mt-2 text-[10px] leading-4 text-[#7b897e]">
          This is a safety bound, not an exact token count: {prepared.fixedTokenUpperBound.toLocaleString()} fixed (prompt and references) plus one token per UTF-8 byte of the text above.
          {' '}{over ? `Over budget by ${Math.abs(remaining).toLocaleString()}.` : `${remaining.toLocaleString()} left.`}
        </p>
      </div>

      <div className={`mt-3 flex items-start gap-2 text-[11px] leading-5 ${expired ? 'text-[#b95545]' : 'text-[#7b897e]'}`} role={expired ? 'alert' : undefined}>
        <Clock size={13} className="mt-1 shrink-0" />
        <span>{expired ? `Prepared requirements expired at ${formatExpiry(prepared.expiresAt)}.` : `Valid until ${formatExpiry(prepared.expiresAt)}. Nothing is generated until you confirm.`}</span>
      </div>

      {hint && <p className="mt-2 flex items-center gap-1.5 text-[10px] text-[#b95545]"><CircleAlert size={11} /> {hint}</p>}

      <div className="mt-4 flex flex-col gap-2.5 sm:flex-row">
        <button
          type="button"
          data-testid="button-confirm-requirements"
          disabled={!enabled}
          onClick={onGenerate}
          className="flex h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#df785b] px-5 text-[13px] font-bold text-[#fffaf4] transition hover:bg-[#cd674d] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#245c4b] disabled:cursor-not-allowed disabled:bg-[#d5d0c5] disabled:text-[#f8f5ed]"
        >
          {busy ? <><LoaderCircle size={16} className="animate-spin" /> Generating</> : <>Confirm requirements &amp; generate <ArrowRight size={16} /></>}
        </button>
        <button
          type="button"
          data-testid="button-discard-preparation"
          disabled={busy}
          onClick={onDiscard}
          className="inline-flex h-[48px] items-center justify-center gap-2 rounded-xl border border-[#dcd8ce] bg-white px-4 text-[12px] font-semibold text-[#456654] hover:bg-[#f4f5ee] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#245c4b] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Undo2 size={14} /> Back to original brief
        </button>
      </div>
    </section>
  );
}

export default RequirementsReview;
