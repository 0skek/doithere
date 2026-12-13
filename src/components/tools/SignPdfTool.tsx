import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import DropZone from '../DropZone';
import SignaturePad, { textInk, type Ink } from '../SignaturePad';
import type { ToolProps } from '../ToolApp';
import { loadForEdit, loadPdfLib, pdfBlob } from '../../lib/pdf';
import { canvasToBlob, closePdf, openPdf, pageSize, renderPage } from '../../lib/pdfRender';
import { stampImage, visualSize } from '../../lib/pdfStamp';
import { baseName, downloadBlob, formatBytes } from '../../lib/files';

/** Position as fractions of the shown page: top-left corner and width. */
interface Placement {
  id: string;
  ink: string;
  page: number;
  x: number;
  y: number;
  w: number;
}

let seq = 0;

export default function SignPdfTool({ tool, initialFiles }: ToolProps) {
  const [file, setFile] = useState<File | null>(null);
  const [count, setCount] = useState(0);
  const [pageNo, setPageNo] = useState(0);
  const [view, setView] = useState<{ url: string; w: number; h: number; page: number } | null>(null);
  const [inks, setInks] = useState<Ink[]>([]);
  const [places, setPlaces] = useState<Placement[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const doc = useRef<PDFDocumentProxy | null>(null);
  const cache = useRef(new Map<number, { url: string; w: number; h: number }>());
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; mode: 'move' | 'size'; sx: number; sy: number; start: Placement } | null>(null);

  const load = async (files: File[]) => {
    const f = files[0];
    closePdf(doc.current);
    doc.current = null;
    cache.current.forEach((v) => URL.revokeObjectURL(v.url));
    cache.current.clear();
    setFile(f);
    setCount(0);
    setPageNo(0);
    setView(null);
    setPlaces([]);
    setError(null);
    setResult(null);
    try {
      const d = await openPdf(f);
      doc.current = d;
      setCount(d.numPages);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  useEffect(() => {
    if (initialFiles.length) load(initialFiles);
    return () => void closePdf(doc.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Render the page on screen (cached), as the reader shows it: rotation applied.
  useEffect(() => {
    const d = doc.current;
    if (!d || !count) return;
    let alive = true;
    (async () => {
      let v = cache.current.get(pageNo);
      if (!v) {
        const size = await pageSize(d, pageNo + 1);
        const c = await renderPage(d, pageNo + 1, { maxSide: 1400 });
        v = { url: URL.createObjectURL(await canvasToBlob(c, 'image/jpeg', 0.85)), w: size.w, h: size.h };
        c.width = c.height = 0;
        cache.current.set(pageNo, v);
      }
      if (alive) setView({ ...v, page: pageNo });
    })().catch((e) => alive && setError((e as Error).message));
    return () => {
      alive = false;
    };
  }, [count, pageNo]);

  const inkById = (id: string) => inks.find((i) => i.id === id)!;

  const place = (ink: Ink) => {
    if (!view) return;
    // About 28% of the page wide, lower right: where signatures usually go.
    const w = Math.min(0.28, (0.2 * view.h) / (view.w * ink.aspect));
    const h = (w * view.w * ink.aspect) / view.h;
    const p: Placement = { id: `p${++seq}`, ink: ink.id, page: pageNo, x: 0.92 - w, y: Math.min(0.92 - h, 0.78), w };
    setPlaces((ps) => [...ps, p]);
    setSelected(p.id);
    setResult(null);
  };

  const addInk = (ink: Ink) => {
    setInks((is) => [...is, ink]);
    place(ink);
  };

  const addDate = async () => {
    const d = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-');
    const ink = await textInk(d, '500 110px "Bricolage Grotesque Variable", system-ui, sans-serif', '#111111', `Date ${d}`);
    if (ink) addInk(ink);
  };

  const update = (id: string, p: Partial<Placement>) => setPlaces((ps) => ps.map((x) => (x.id === id ? { ...x, ...p } : x)));
  const remove = (id: string) => {
    setPlaces((ps) => ps.filter((x) => x.id !== id));
    setSelected(null);
    setResult(null);
  };

  const onAll = (p: Placement) => {
    const others = Array.from({ length: count }, (_, i) => i).filter((i) => i !== p.page && !places.some((q) => q.ink === p.ink && q.page === i));
    setPlaces((ps) => [...ps, ...others.map((page) => ({ ...p, id: `p${++seq}`, page }))]);
    setResult(null);
  };

  const hFrac = (p: Placement) => (view ? (p.w * view.w * inkById(p.ink).aspect) / view.h : 0);

  const down = (p: Placement, mode: 'move' | 'size') => (e: RPointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    stage.current?.setPointerCapture(e.pointerId);
    setSelected(p.id);
    drag.current = { id: p.id, mode, sx: e.clientX, sy: e.clientY, start: p };
  };
  const move = (e: RPointerEvent) => {
    const d = drag.current;
    const r = stage.current?.getBoundingClientRect();
    if (!d || !r) return;
    const dx = (e.clientX - d.sx) / r.width;
    const dy = (e.clientY - d.sy) / r.height;
    const s = d.start;
    if (d.mode === 'move') {
      update(d.id, { x: Math.max(0, Math.min(1 - s.w, s.x + dx)), y: Math.max(0, Math.min(1 - hFrac(s), s.y + dy)) });
    } else {
      const ratio = hFrac(s) / s.w;
      const w = Math.max(0.04, Math.min(1 - s.x, (1 - s.y) / ratio, s.w + dx));
      update(d.id, { w });
    }
    setResult(null);
  };
  const up = () => (drag.current = null);

  const key = (p: Placement) => (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 0.02 : 0.004;
    const m: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (m[e.key]) {
      e.preventDefault();
      update(p.id, { x: Math.max(0, Math.min(1 - p.w, p.x + m[e.key][0])), y: Math.max(0, Math.min(1 - hFrac(p), p.y + m[e.key][1])) });
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      remove(p.id);
    }
  };

  const download = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const lib = await loadPdfLib();
      const out = await loadForEdit(file);
      const pages = out.getPages();
      const embedded = new Map<string, Awaited<ReturnType<typeof out.embedPng>>>();
      for (const p of places) {
        const ink = inkById(p.ink);
        if (!embedded.has(ink.id)) embedded.set(ink.id, await out.embedPng(await ink.blob.arrayBuffer()));
        const page = pages[p.page];
        const { w: W, h: H } = visualSize(page);
        const w = p.w * W;
        const h = w * ink.aspect;
        stampImage(lib, page, embedded.get(ink.id)!, { u: p.x * W, v: H - p.y * H - h, w, h });
      }
      const blob = pdfBlob(await out.save({ useObjectStreams: true }));
      downloadBlob(blob, `${baseName(file.name)}-signed.pdf`);
      const n = new Set(places.map((p) => p.page)).size;
      setResult(`${places.length} item${places.length > 1 ? 's' : ''} on ${n} page${n > 1 ? 's' : ''} · ${formatBytes(blob.size)}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const here = places.filter((p) => p.page === pageNo);
  const sel = places.find((p) => p.id === selected && p.page === pageNo);

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="space-y-4">
        <DropZone accept={tool.accepts} multiple={false} onFiles={load} compact={!!file} />
        {file && (
          <div className="panel p-4">
            <div className="flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{file.name}</p>
                <p className="font-mono text-xs text-muted">{count ? `${count} page${count > 1 ? 's' : ''} · ${formatBytes(file.size)}` : error ? '' : 'reading…'}</p>
              </div>
              {count > 1 && (
                <div className="flex items-center gap-1" role="group" aria-label="Page">
                  <button className="btn h-9 w-9 p-0" aria-label="Previous page" disabled={pageNo === 0} onClick={() => setPageNo(pageNo - 1)}>
                    ‹
                  </button>
                  <span className="min-w-[5.5rem] text-center font-mono text-xs tabular-nums text-muted" aria-live="polite">
                    page {pageNo + 1} / {count}
                  </span>
                  <button className="btn h-9 w-9 p-0" aria-label="Next page" disabled={pageNo >= count - 1} onClick={() => setPageNo(pageNo + 1)}>
                    ›
                  </button>
                </div>
              )}
            </div>
            <div className="mt-4 grid place-items-center rounded-xl bg-line/40 p-3" onPointerDown={() => setSelected(null)}>
              {view && view.page === pageNo ? (
                <div
                  ref={stage}
                  className="relative touch-none select-none border border-line bg-white shadow-sm"
                  style={{ width: `min(100%, calc(70vh * ${view.w / view.h}))`, aspectRatio: `${view.w} / ${view.h}` }}
                  onPointerMove={move}
                  onPointerUp={up}
                  onPointerCancel={up}
                >
                  <img src={view.url} alt={`Page ${pageNo + 1}`} draggable={false} className="block h-full w-full" />
                  {here.map((p) => {
                    const ink = inkById(p.ink);
                    const on = p.id === selected;
                    return (
                      <div
                        key={p.id}
                        role="button"
                        tabIndex={0}
                        aria-label={`${ink.label} on page ${pageNo + 1}. Drag or use arrow keys to move, Delete to remove.`}
                        onPointerDown={down(p, 'move')}
                        onKeyDown={key(p)}
                        onFocus={() => setSelected(p.id)}
                        className={`absolute cursor-move outline-none ${on ? 'ring-2 ring-accent' : 'ring-1 ring-transparent hover:ring-accent/50'}`}
                        style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%`, width: `${p.w * 100}%`, height: `${hFrac(p) * 100}%` }}
                      >
                        <img src={ink.url} alt="" draggable={false} className="pointer-events-none h-full w-full" />
                        {on && (
                          <>
                            <button
                              aria-label={`Remove ${ink.label}`}
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={() => remove(p.id)}
                              className="absolute -top-3 -right-3 grid h-7 w-7 place-items-center rounded-full border-2 border-white bg-bad text-sm leading-none text-white shadow"
                            >
                              ×
                            </button>
                            <span
                              aria-hidden="true"
                              onPointerDown={down(p, 'size')}
                              className="absolute -right-5 -bottom-5 grid h-10 w-10 cursor-nwse-resize place-items-center"
                            >
                              <span className="h-4 w-4 rounded-full border-2 border-white bg-accent shadow" />
                            </span>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="aspect-[1/1.414] w-full max-w-[24rem] animate-pulse rounded bg-line/60" />
              )}
            </div>
            {sel && count > 1 && (
              <div className="fade-in mt-3 flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted">Selected: {inkById(sel.ink).label}</span>
                <button className="btn h-9" onClick={() => onAll(sel)}>
                  Same place on every page
                </button>
              </div>
            )}
          </div>
        )}
        {error && <p className="pop text-sm text-bad">{error}</p>}
      </div>

      <aside className="panel h-fit space-y-5 p-5">
        <SignaturePad onInk={addInk} />
        {inks.length > 0 && (
          <div>
            <p className="label mb-2">Add again to page {pageNo + 1}</p>
            <div className="grid grid-cols-2 gap-2">
              {inks.map((i) => (
                <button key={i.id} className="grid h-14 place-items-center rounded-md border border-line bg-white p-1.5 hover:border-ink" onClick={() => place(i)} aria-label={`Place ${i.label} on page ${pageNo + 1}`} disabled={!view}>
                  <img src={i.url} alt="" className="max-h-full max-w-full" />
                </button>
              ))}
            </div>
          </div>
        )}
        <button className="btn h-10 w-full" disabled={!view} onClick={addDate}>
          + Today’s date
        </button>
        <button className="btn btn-primary w-full py-3 text-base" disabled={!places.length || busy} onClick={download}>
          {busy ? 'Signing…' : !file ? 'Add a PDF' : places.length ? 'Download signed PDF' : 'Place a signature first'}
        </button>
        {result && <p className="pop text-sm text-good">✓ Downloaded · {result}</p>}
        <p className="text-xs text-muted">Your signature stays in this tab only. It is not saved or uploaded.</p>
      </aside>
    </div>
  );
}
