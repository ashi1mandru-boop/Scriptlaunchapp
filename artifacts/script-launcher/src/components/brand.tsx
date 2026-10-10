import { Code2 } from 'lucide-react';

export function Mark() {
  return (
    <div className="flex items-center gap-2.5" aria-label="ScriptLaunch">
      <span className="grid h-9 w-9 place-items-center rounded-xl bg-[#245c4b] text-[#f8f2e6] shadow-sm">
        <Code2 size={19} strokeWidth={2.2} />
      </span>
      <span className="font-[Manrope] text-[17px] font-extrabold tracking-[-.06em] text-[#18392f]">script<span className="text-[#df785b]">launch</span></span>
    </div>
  );
}
