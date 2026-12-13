import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { normalizeFile } from '../lib/files';

interface Props {
  accept: string[];
  multiple: boolean;
  onFiles: (files: File[]) => void;
  /** Compact variant once files are loaded ("add more"). */
  compact?: boolean;
  /** Offer a "try a sample" button that creates a demo file on this device. */
  sample?: () => Promise<File>;
}

function matches(type: string, accept: string[]) {
  return accept.some((a) => a === type || (a.endsWith('/') && type.startsWith(a)));
}

const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');

/**
 * The whole window is the drop target: dragging a file anywhere over the page
 * shows an overlay, so nobody has to aim. The visible box is for clicking.
 */
export default function DropZone({ accept, multiple, onFiles, compact, sample }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState<{ count: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [making, setMaking] = useState(false);

  const take = useCallback(
    async (list: FileList | File[]) => {
      const files = await Promise.all(Array.from(list).map(normalizeFile));
      const ok = files.filter((f) => matches(f.type, accept));
      const rejected = files.length - ok.length;
      setError(rejected ? `${rejected} file${rejected > 1 ? 's' : ''} skipped — this tool doesn't accept that format.` : null);
      if (ok.length) onFiles(multiple ? ok : ok.slice(0, 1));
    },
    [accept, multiple, onFiles],
  );

  // The input is in the server-rendered HTML, so on a slow phone a file can be picked
  // before this component hydrates and its onChange exists. Take that file now.
  useEffect(() => {
    const el = input.current;
    if (el?.files?.length) {
      take(el.files);
      el.value = '';
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Paste anywhere on the page (Ctrl/Cmd+V a screenshot).
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, [contenteditable]')) return;
      const files = Array.from(e.clipboardData?.files ?? []);
      if (files.length) {
        e.preventDefault();
        take(files);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [take]);

  // Page-wide drag & drop. dragenter/leave fire per child element, so count depth.
  useEffect(() => {
    let depth = 0;
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (depth++ === 0) setDrag({ count: e.dataTransfer?.items.length ?? 0 });
    };
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      if (--depth <= 0) {
        depth = 0;
        setDrag(null);
      }
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDrag(null);
      if (e.dataTransfer?.files.length) take(e.dataTransfer.files);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, [take]);

  const trySample = async (e: MouseEvent) => {
    e.stopPropagation();
    if (!sample || making) return;
    setMaking(true);
    try {
      take([await sample()]);
    } finally {
      setMaking(false);
    }
  };

  const acceptAttr = accept.join(',') + (accept.some((a) => a.includes('heic')) ? ',.heic,.heif' : '');
  const n = drag?.count ?? 0;
  const dragLabel = n > 1 ? (multiple ? `${n} files` : 'one file (the first)') : n === 1 ? 'your file' : multiple ? 'your files' : 'your file';

  const fileInput = (
    <input
      ref={input}
      type="file"
      className="hidden"
      accept={acceptAttr}
      multiple={multiple}
      onChange={(e) => {
        if (e.target.files) take(e.target.files);
        e.target.value = '';
      }}
    />
  );

  const overlay = drag && (
    <div aria-hidden="true" className="fade-in pointer-events-none fixed inset-0 z-50 bg-paper/85 backdrop-blur-sm">
      <div className="absolute inset-6 sm:inset-10">
        <CropMarks active big />
      </div>
      <div className="grid h-full place-items-center p-6">
        <div className="pop text-center">
          <p className="label">It stays on this device</p>
          <p className="mt-3 text-4xl font-semibold tracking-tight sm:text-5xl">Let go to drop {dragLabel}.</p>
        </div>
      </div>
    </div>
  );

  const pick = () => input.current?.click();

  if (compact) {
    return (
      <div>
        <button
          type="button"
          onClick={pick}
          className={`group relative w-full rounded-sm px-4 py-4 text-left text-sm text-muted transition-colors duration-300 ${drag ? 'bg-accent/5' : 'bg-card/60 hover:bg-card'}`}
        >
          <CropMarks active={!!drag} small />
          <span className="font-medium text-ink transition-colors group-hover:text-accent">+ Add {multiple ? 'more files' : 'a different file'}</span>
          <span className="hidden pointer-fine:inline"> — drop anywhere, click or paste</span>
        </button>
        {fileInput}
        {error && <p className="pop mt-2 text-sm text-bad">{error}</p>}
        {overlay}
      </div>
    );
  }

  return (
    <div>
      <div
        onClick={pick}
        className={`group relative cursor-pointer rounded-sm px-7 py-12 transition-colors duration-300 sm:px-12 sm:py-16 ${drag ? 'bg-accent/5' : 'bg-card/60 hover:bg-card'}`}
      >
        <CropMarks active={!!drag} />

        <p className="label">{drag ? 'Let go' : 'Nothing gets uploaded'}</p>
        <p className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">Just drop the {multiple ? 'files' : 'file'}.</p>
        <p className="mt-2 text-muted">We'll recognise {multiple ? 'them' : 'it'} for you.</p>

        <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-3">
          <button type="button" onClick={(e) => (e.stopPropagation(), pick())} className="btn btn-primary px-5">
            Choose {multiple ? 'files' : 'a file'}
          </button>
          {sample && (
            <button type="button" onClick={trySample} disabled={making} className="text-sm text-muted underline decoration-line underline-offset-4 transition-colors hover:text-ink hover:decoration-ink">
              {making ? 'Making one…' : 'or try a sample'}
            </button>
          )}
        </div>
      </div>
      {fileInput}
      {error && <p className="pop mt-2 text-sm text-bad">{error}</p>}
      {overlay}
    </div>
  );
}

/**
 * Printer's crop marks instead of a dashed border. They close in like a
 * viewfinder on hover, and further (in accent) while a file is dragged over.
 */
function CropMarks({ active, small, big }: { active: boolean; small?: boolean; big?: boolean }) {
  const pos = big ? 'inset-0' : active ? (small ? 'inset-1.5' : 'inset-4') : small ? 'inset-0 group-hover:inset-1' : 'inset-0 group-hover:inset-2';
  const colour = active ? 'border-accent' : 'border-ink/70';
  const size = big ? 'h-10 w-10' : small ? 'h-3 w-3' : 'h-5 w-5';
  const mark = `absolute ${size} ${colour} transition-colors duration-300`;
  return (
    <div aria-hidden="true" className={`pointer-events-none absolute transition-all duration-300 ease-[cubic-bezier(0.3,1.3,0.5,1)] ${pos}`}>
      <span className={`${mark} left-0 top-0 border-l-2 border-t-2`} />
      <span className={`${mark} right-0 top-0 border-r-2 border-t-2`} />
      <span className={`${mark} bottom-0 left-0 border-b-2 border-l-2`} />
      <span className={`${mark} bottom-0 right-0 border-b-2 border-r-2`} />
    </div>
  );
}
