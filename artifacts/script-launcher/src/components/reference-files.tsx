import { useState } from 'react';
import { CircleAlert, CloudUpload, FileSpreadsheet, FileText, X } from 'lucide-react';

export function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface Props {
  files: File[];
  allowedExtensions: string[];
  maxFiles: number;
  maxFileSize: number;
  disabled: boolean;
  error: string;
  onAdd: (files: FileList | File[]) => void;
  onRemove: (index: number) => void;
}

export function ReferenceFiles({ files, allowedExtensions, maxFiles, maxFileSize, disabled, error, onAdd, onRemove }: Props) {
  const [dragging, setDragging] = useState(false);
  const label = allowedExtensions.map((e) => e.replace(/^\./, '').toUpperCase()).join(', ');
  return (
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
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={(e) => { e.preventDefault(); setDragging(false); }}
        onDrop={(e) => { e.preventDefault(); setDragging(false); onAdd(e.dataTransfer.files); }}
        className={`group flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed px-4 py-4 text-center transition ${dragging ? 'border-[#4a8a70] bg-[#eaf2e9]' : 'border-[#d2d6cc] bg-[#f7f6ef] hover:border-[#7aa087] hover:bg-[#f0f3eb]'}`}
      >
        <span className="mb-2 grid h-9 w-9 place-items-center rounded-xl bg-[#e8eee5] text-[#54816d] transition group-hover:-translate-y-0.5"><CloudUpload size={19} /></span>
        <span className="text-[12px] font-semibold text-[#3a584b]">Drop files here or <span className="text-[#458168] underline underline-offset-2">browse</span></span>
        <span className="mt-1 text-[10px] text-[#929c93]">{label || 'PDF, Excel, Word'} · up to {formatBytes(maxFileSize)} each</span>
        <input id="reference-files" data-testid="input-reference-files" type="file" disabled={disabled} multiple
          accept={allowedExtensions.map((ext) => (ext.startsWith('.') ? ext : `.${ext}`)).join(',')} className="sr-only"
          onChange={(e) => { if (e.target.files) onAdd(e.target.files); e.target.value = ''; }} />
      </label>
      {files.length > 0 && (
        <div className="mt-2 space-y-2">
          {files.map((file, index) => (
            <div key={`${file.name}-${file.size}`} data-testid={`file-reference-${index}`} className="flex items-center gap-3 rounded-lg border border-[#e8e4da] bg-[#fffdf8] px-3 py-2.5">
              <span className="text-[#668b75]">{/\.(xlsx?|csv)$/i.test(file.name) ? <FileSpreadsheet size={18} /> : <FileText size={18} />}</span>
              <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-[#405c4d]">{file.name}</span>
              <span className="font-mono text-[10px] text-[#a0a89f]">{formatBytes(file.size)}</span>
              <button type="button" disabled={disabled} data-testid={`button-remove-file-${index}`} aria-label={`Remove ${file.name}`} onClick={() => onRemove(index)} className="grid h-7 w-7 place-items-center rounded-md text-[#839087] transition hover:bg-[#f4e5df] hover:text-[#b75d45]"><X size={14} /></button>
            </div>
          ))}
        </div>
      )}
      {error && <p role="alert" data-testid="status-upload-error" className="mt-2 flex items-center gap-1.5 text-[11px] text-[#b95545]"><CircleAlert size={13} />{error}</p>}
    </div>
  );
}
