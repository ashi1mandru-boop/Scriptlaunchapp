import { useState } from 'react';
import type { AppsScriptSource } from '@workspace/api-client-react';
import { FileCode2 } from 'lucide-react';

export function CodeViewer({ files, title }: { files: AppsScriptSource[]; title: string }) {
  const [active, setActive] = useState(0);
  const file = files[Math.min(active, files.length - 1)];
  if (!file) return null;
  return (
    <section data-testid="panel-saved-source" className="overflow-hidden rounded-[18px] border border-[#ded9ce] bg-[#fbf9f3]">
      <div className="flex items-center gap-2 border-b border-[#e9e4d9] px-4 py-3">
        <FileCode2 size={15} className="text-[#55806f]" />
        <p className="flex-1 truncate text-[12px] font-bold text-[#334e42]">{title}</p>
        <span className="font-mono text-[9px] uppercase tracking-wider text-[#929c93]">Read only</span>
      </div>
      <div className="flex gap-1 overflow-x-auto border-b border-[#e9e4d9] bg-[#f3f0e6] px-2 py-1.5" role="tablist">
        {files.map((f, i) => (
          <button key={f.name} type="button" role="tab" aria-selected={i === active} data-testid={`tab-source-${f.name}`} onClick={() => setActive(i)} className={`shrink-0 rounded-md px-2.5 py-1 font-mono text-[10px] ${i === active ? 'bg-[#fffdf8] text-[#244237] shadow-sm' : 'text-[#7b897e] hover:text-[#385246]'}`}>{f.name}</button>
        ))}
      </div>
      <pre tabIndex={0} data-testid={`text-saved-source-${file.name}`} aria-label={`Source of ${file.name}`} className="max-h-[420px] overflow-auto whitespace-pre p-4 font-mono text-[11px] leading-5 text-[#2f4a3e]">{file.source}</pre>
    </section>
  );
}
