import { useEffect, useMemo, useState } from 'react';
import DropZone from './DropZone';
import { toolsForFile, TOOLS, type ToolMeta } from '../tools/registry';
import { stashFiles } from '../lib/storage';
import { formatBytes } from '../lib/files';
import { makeSampleImage } from '../lib/sample';

const ALL_ACCEPT = Array.from(new Set(TOOLS.flatMap((t) => t.accepts)));
const VIEWABLE = ['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif', 'image/bmp'];

/** Up to three dropped files, fanned out like a hand of cards. */
function Fan({ files }: { files: File[] }) {
  const shown = files.slice(0, 3);
  const urls = useMemo(() => shown.map((f) => (VIEWABLE.includes(f.type) ? URL.createObjectURL(f) : null)), [files]);
  useEffect(() => () => urls.forEach((u) => u && URL.revokeObjectURL(u)), [urls]);
  const mid = (shown.length - 1) / 2;
  return (
    <div className="relative h-16 w-20 shrink-0" aria-hidden="true">
      {shown.map((f, i) => (
        <div
          key={i}
          className="pop absolute left-2 top-0 h-16 w-16 overflow-hidden rounded-lg border border-line bg-paper shadow-sm"
          // rotate/translate (not transform) so they stack with the `pop` entry animation.
          style={{ rotate: `${(i - mid) * 9}deg`, translate: `${(i - mid) * 6}px 0`, animationDelay: `${i * 70}ms`, zIndex: i }}
        >
          {urls[i] ? (
            <img src={urls[i]!} alt="" className="h-full w-full object-cover" />
          ) : (
            <span className="grid h-full place-items-center font-mono text-[10px] uppercase text-muted">{f.name.split('.').pop()}</span>
          )}
        </div>
      ))}
    </div>
  );
}

/** Universal drop zone: detect what was dropped, suggest the tools that fit. */
export default function HomeDrop() {
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  // Suggest tools that accept every dropped file; single-file tools only when one file was dropped.
  const suggestions: ToolMeta[] = files.length
    ? TOOLS.filter((t) => files.every((f) => toolsForFile(f.type).includes(t)) && (t.multiple || files.length === 1))
    : [];

  const open = async (t: ToolMeta) => {
    setBusy(t.id);
    await stashFiles(files);
    window.location.href = `/${t.slug}`;
  };

  // Number keys pick a suggestion; Esc starts over.
  useEffect(() => {
    if (!files.length) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement)?.closest('input, textarea, [contenteditable]')) return;
      if (e.key === 'Escape') return setFiles([]);
      const n = Number(e.key);
      if (n >= 1 && n <= suggestions.length && !busy) open(suggestions[n - 1]);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!files.length) {
    return (
      <DropZone
        accept={ALL_ACCEPT}
        multiple
        onFiles={setFiles}
        sample={makeSampleImage}
      />
    );
  }

  return (
    <div className="pop panel p-5 sm:p-6">
      <div className="flex items-center gap-4">
        <Fan files={files} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{files.length === 1 ? files[0].name : `${files.length} files`}</p>
          <p className="font-mono text-xs text-muted">{formatBytes(files.reduce((s, f) => s + f.size, 0))} · still on your device</p>
        </div>
        <button className="self-start text-sm text-muted underline-offset-4 hover:text-ink hover:underline" onClick={() => setFiles([])}>
          Start over
        </button>
      </div>
      <p className="label mt-6 mb-3">What do you want to do?</p>
      {suggestions.length ? (
        <div className="grid gap-2 sm:grid-cols-2">
          {suggestions.map((t, i) => (
            <button
              key={t.id}
              disabled={!!busy}
              onClick={() => open(t)}
              style={{ animationDelay: `${80 + i * 50}ms` }}
              className={`rise group flex items-start gap-3 rounded-xl border bg-paper/50 px-4 py-3 text-left transition-all hover:-translate-y-0.5 hover:border-ink hover:shadow-sm active:scale-[0.98] ${busy === t.id ? 'border-accent' : 'border-line'}`}
            >
              <kbd className="mt-0.5 hidden h-5 w-5 shrink-0 place-items-center rounded border border-line font-mono text-[10px] text-muted transition-colors group-hover:border-ink group-hover:text-ink sm:grid">
                {i + 1}
              </kbd>
              <span className="min-w-0 flex-1">
                <span className="flex items-center justify-between font-medium">
                  {t.name}
                  <span className="font-mono text-muted transition-transform group-hover:translate-x-1">{busy === t.id ? '…' : '→'}</span>
                </span>
                <span className="mt-0.5 block text-xs text-muted">{t.summary}</span>
              </span>
            </button>
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted">No tool handles that combination yet. Try dropping a single file, or one type at a time.</p>
      )}
      {suggestions.length > 1 && <p className="mt-4 hidden text-xs text-muted sm:block">Tip: press a number key to pick, Esc to start over.</p>}
    </div>
  );
}
