import { useEffect, useRef, useState } from 'react';
import DropZone from '../DropZone';
import type { ToolProps } from '../ToolApp';
import { Segmented } from '../controls';
import { assertSize, decodeToBitmap } from '../../lib/decode';
import { compressToSize, encodeImage } from '../../lib/imageClient';
import { blackAndWhite, cleanPaper, greyscale } from '../../lib/enhance';
import { baseName, downloadBlob, downloadZip, formatBytes } from '../../lib/files';
import { detectQuad, rotateQuad, warp, type Pt, type Quad } from '../../lib/scan';
import { A4, loadPdfLib } from '../../lib/pdf';

type Look = 'colour' | 'clean' | 'grey' | 'bw';
type Out = 'pdf' | 'jpg';

interface Page {
  id: number;
  file: File;
  bmp: ImageBitmap;
  url: string;
  quad: Quad;
}

const LOOKS: [Look, string][] = [
  ['clean', 'Clean'],
  ['colour', 'Original'],
  ['grey', 'Grey'],
  ['bw', 'B&W'],
];

/** Output resolution: ~200 dpi on A4, plenty for certificates and forms. */
const MAX_SIDE = 2200;
let seq = 1;

function applyLook(img: ImageData, look: Look) {
  if (look === 'clean') cleanPaper(img, 0.8);
  else if (look === 'grey') cleanPaper(greyscale(img), 0.6);
  else if (look === 'bw') blackAndWhite(img);
  return img;
}

async function previewUrl(bmp: ImageBitmap) {
  const k = Math.min(1, 1400 / Math.max(bmp.width, bmp.height));
  const c = new OffscreenCanvas(Math.round(bmp.width * k), Math.round(bmp.height * k));
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  return URL.createObjectURL(await c.convertToBlob({ type: 'image/jpeg', quality: 0.85 }));
}

/** Drag the four corners onto the page. Coordinates are source pixels. */
function CornerEditor({ page, onChange }: { page: Page; onChange: (q: Quad) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const active = useRef<number | null>(null);
  const { width: W, height: H } = page.bmp;
  const q = page.quad;

  const toImg = (e: React.PointerEvent): Pt => {
    const r = box.current!.getBoundingClientRect();
    return [Math.max(0, Math.min(W, ((e.clientX - r.left) / r.width) * W)), Math.max(0, Math.min(H, ((e.clientY - r.top) / r.height) * H))];
  };
  const move = (e: React.PointerEvent) => {
    if (active.current === null) return;
    const next = q.map((p, i) => (i === active.current ? toImg(e) : p)) as Quad;
    onChange(next);
  };
  const keys = (i: number) => (e: React.KeyboardEvent) => {
    const step = (e.shiftKey ? 40 : 8) * (W / (box.current?.clientWidth || W));
    const d: Record<string, Pt> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (!d[e.key]) return;
    e.preventDefault();
    onChange(q.map((p, j) => (j === i ? [Math.max(0, Math.min(W, p[0] + d[e.key][0])), Math.max(0, Math.min(H, p[1] + d[e.key][1]))] : p)) as Quad);
  };
  // Handle radius in image pixels for a ~22 px on-screen target.
  const r = (W / (box.current?.clientWidth || 600)) * 11;
  const names = ['top-left', 'top-right', 'bottom-right', 'bottom-left'];

  return (
    <div className="grid place-items-center rounded-xl bg-ink/90 p-3">
      <div ref={box} className="relative touch-none select-none" style={{ width: `min(100%, calc(62vh * ${W / H}))` }} onPointerMove={move} onPointerUp={() => (active.current = null)} onPointerCancel={() => (active.current = null)}>
        <img src={page.url} alt="" draggable={false} className="block w-full" />
        <svg viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 h-full w-full overflow-visible">
          <path d={`M0 0H${W}V${H}H0Z M${q.map((p) => p.join(' ')).join(' L')} Z`} fill="rgb(0 0 0 / 0.45)" fillRule="evenodd" />
          <polygon points={q.map((p) => p.join(',')).join(' ')} fill="none" stroke="var(--color-accent)" strokeWidth={r * 0.25} strokeLinejoin="round" />
          {q.map(([x, y], i) => (
            <g
              key={i}
              role="slider"
              tabIndex={0}
              aria-label={`Move the ${names[i]} corner`}
              aria-valuetext={`${Math.round(x)}, ${Math.round(y)}`}
              onKeyDown={keys(i)}
              onPointerDown={(e) => {
                e.preventDefault();
                (e.currentTarget as Element).setPointerCapture(e.pointerId);
                active.current = i;
              }}
              className="cursor-grab outline-none active:cursor-grabbing [&:focus-visible>circle:last-child]:stroke-[var(--color-accent)]"
            >
              <circle cx={x} cy={y} r={r * 2.2} fill="transparent" />
              <circle cx={x} cy={y} r={r} fill="#fff" stroke="var(--color-ink)" strokeWidth={r * 0.25} />
            </g>
          ))}
        </svg>
      </div>
    </div>
  );
}

async function render(page: Page, look: Look, maxSide: number) {
  // Yield first so the "Working…" state paints before the CPU-heavy warp.
  await new Promise((r) => setTimeout(r, 0));
  return applyLook(warp(page.bmp, page.quad, maxSide), look);
}

export default function ScanTool({ tool, initialFiles }: ToolProps) {
  const [pages, setPages] = useState<Page[]>([]);
  const [sel, setSel] = useState(0);
  const [look, setLook] = useState<Look>('clean');
  const [out, setOut] = useState<Out>('pdf');
  const [limit, setLimit] = useState(false);
  const [limitKb, setLimitKb] = useState(300);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const page = pages[sel];

  const add = async (files: File[]) => {
    setError(null);
    const fresh: Page[] = [];
    for (const file of files) {
      try {
        const bmp = await decodeToBitmap(file);
        assertSize(bmp.width, bmp.height);
        fresh.push({ id: seq++, file, bmp, url: await previewUrl(bmp), quad: detectQuad(bmp) });
      } catch (e) {
        setError(`${file.name}: ${(e as Error).message}`);
      }
    }
    setPages((p) => {
      if (fresh.length) setSel(p.length);
      return [...p, ...fresh];
    });
  };

  useEffect(() => {
    if (initialFiles.length) add(initialFiles);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Live preview of the selected page at a modest size.
  const gen = useRef(0);
  useEffect(() => {
    if (!page) return setPreview(null);
    const mine = ++gen.current;
    const t = setTimeout(async () => {
      const img = await render(page, look, 900);
      if (mine !== gen.current) return;
      const c = new OffscreenCanvas(img.width, img.height);
      c.getContext('2d')!.putImageData(img, 0, 0);
      const url = URL.createObjectURL(await c.convertToBlob({ type: 'image/jpeg', quality: 0.85 }));
      setPreview((old) => {
        if (old) URL.revokeObjectURL(old);
        return url;
      });
    }, 160);
    return () => clearTimeout(t);
  }, [page, page?.quad, look]);

  const update = (id: number, patch: Partial<Page>) => setPages((ps) => ps.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  const remove = (id: number) =>
    setPages((ps) => {
      const p = ps.find((x) => x.id === id);
      if (p) {
        p.bmp.close();
        URL.revokeObjectURL(p.url);
      }
      const next = ps.filter((x) => x.id !== id);
      setSel((s) => Math.max(0, Math.min(s, next.length - 1)));
      return next;
    });
  const moveBy = (i: number, d: number) =>
    setPages((ps) => {
      const j = i + d;
      if (j < 0 || j >= ps.length) return ps;
      const n = [...ps];
      [n[i], n[j]] = [n[j], n[i]];
      setSel(j);
      return n;
    });

  const exportAll = async () => {
    setBusy('Flattening pages…');
    setError(null);
    setResult(null);
    try {
      // A PDF adds ~1 KB per page plus a little for the file itself.
      const budget = limit ? Math.max(8 * 1024, Math.floor((limitKb * 1000 - 1500 - pages.length * 900) / pages.length)) : 0;
      const images: { bytes: ArrayBuffer; w: number; h: number; name: string }[] = [];
      for (let i = 0; i < pages.length; i++) {
        setBusy(`Page ${i + 1} of ${pages.length}…`);
        const img = await render(pages[i], look, MAX_SIDE);
        const name = `${baseName(pages[i].file.name)}-scan.jpg`;
        if (budget) {
          const r = await compressToSize(img, 'jpeg', budget);
          images.push({ bytes: r.buffer, w: r.width, h: r.height, name });
        } else {
          const { width: w, height: h } = img;
          images.push({ bytes: await encodeImage(img, 'jpeg', look === 'bw' ? 70 : 82), w, h, name });
        }
      }
      if (out === 'jpg') {
        const files = images.map((im) => ({ name: im.name, blob: new Blob([im.bytes], { type: 'image/jpeg' }) }));
        const total = files.reduce((s, f) => s + f.blob.size, 0);
        if (files.length === 1) downloadBlob(files[0].blob, files[0].name);
        else await downloadZip(files, 'scans.zip');
        setResult(`${files.length} JPG${files.length > 1 ? 's' : ''} · ${formatBytes(total)}`);
      } else {
        setBusy('Making the PDF…');
        const { PDFDocument } = await loadPdfLib();
        const doc = await PDFDocument.create();
        for (const im of images) {
          const jpg = await doc.embedJpg(im.bytes);
          // A4, turned to match the page; the scan fills it edge to edge, keeping its shape.
          const land = im.w > im.h;
          const pw = land ? A4.h : A4.w;
          const ph = land ? A4.w : A4.h;
          const s = Math.min(pw / im.w, ph / im.h);
          const p = doc.addPage([pw, ph]);
          p.drawImage(jpg, { x: (pw - im.w * s) / 2, y: (ph - im.h * s) / 2, width: im.w * s, height: im.h * s });
        }
        doc.setTitle('Scanned document');
        doc.setCreator('DoItHere');
        const blob = new Blob([(await doc.save()) as BlobPart], { type: 'application/pdf' });
        downloadBlob(blob, `${baseName(pages[0].file.name)}-scan.pdf`);
        const over = limit && blob.size > limitKb * 1000;
        setResult(`${pages.length}-page PDF · ${formatBytes(blob.size)}${over ? ` — still over ${limitKb} KB; try B&W or fewer pages` : ''}`);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (!pages.length) return <DropZone accept={tool.accepts} multiple onFiles={add} />;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="space-y-4">
        <div className="panel p-3 sm:p-4">
          {page && <CornerEditor page={page} onChange={(quad) => update(page.id, { quad })} />}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button className="btn" onClick={() => page && update(page.id, { quad: detectQuad(page.bmp) })}>
              Auto-detect
            </button>
            <button
              className="btn"
              onClick={() =>
                page &&
                update(page.id, {
                  quad: [
                    [0, 0],
                    [page.bmp.width, 0],
                    [page.bmp.width, page.bmp.height],
                    [0, page.bmp.height],
                  ],
                })
              }
            >
              Whole photo
            </button>
            <button className="btn" onClick={() => page && update(page.id, { quad: rotateQuad(page.quad) })}>
              ↻ Rotate
            </button>
            <span className="ml-auto text-xs text-muted">Drag the corners onto the page edges.</span>
          </div>
        </div>

        {/* Page strip */}
        <div className="panel p-3">
          <ol className="flex gap-2 overflow-x-auto pb-1">
            {pages.map((p, i) => (
              <li key={p.id} className="shrink-0">
                <button
                  onClick={() => setSel(i)}
                  aria-current={i === sel}
                  className={`relative block h-24 w-20 overflow-hidden rounded-md border-2 transition-colors ${i === sel ? 'border-accent' : 'border-line hover:border-ink/50'}`}
                >
                  <img src={p.url} alt={`Page ${i + 1}`} className="h-full w-full object-cover" />
                  <span className="absolute bottom-0 left-0 bg-ink px-1.5 font-mono text-[10px] text-paper">{i + 1}</span>
                </button>
                {i === sel && (
                  <div className="mt-1 flex justify-between text-xs">
                    <button aria-label="Move page left" className="px-1 text-muted hover:text-ink disabled:opacity-30" disabled={i === 0} onClick={() => moveBy(i, -1)}>
                      ←
                    </button>
                    <button aria-label="Remove page" className="px-1 text-muted hover:text-bad" onClick={() => remove(p.id)}>
                      ✕
                    </button>
                    <button aria-label="Move page right" className="px-1 text-muted hover:text-ink disabled:opacity-30" disabled={i === pages.length - 1} onClick={() => moveBy(i, 1)}>
                      →
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ol>
          <div className="mt-2">
            <DropZone accept={tool.accepts} multiple onFiles={add} compact />
          </div>
        </div>
        {error && <p className="pop text-sm text-bad">{error}</p>}
      </div>

      <aside className="panel h-fit space-y-5 p-4 sm:p-5">
        <div className="grid min-h-48 place-items-center rounded-lg bg-paper p-2">
          {preview ? <img src={preview} alt="Flattened page preview" className="max-h-80 border border-line shadow-sm" /> : <div className="h-48 w-36 animate-pulse rounded bg-line/60" />}
        </div>
        <Segmented label="Look" value={look} options={LOOKS} onChange={setLook} />
        <Segmented
          label="Save as"
          value={out}
          options={[
            ['pdf', 'PDF'],
            ['jpg', pages.length > 1 ? 'JPGs (ZIP)' : 'JPG'],
          ]}
          onChange={setOut}
        />
        <div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={limit} onChange={(e) => setLimit(e.target.checked)} className="accent-[var(--color-accent)]" />
            Keep {out === 'pdf' ? 'the PDF' : 'each JPG'} under a size limit
          </label>
          {limit && (
            <div className="mt-2 flex items-center gap-2">
              <input type="number" inputMode="numeric" min={20} className="field w-28 font-mono" value={limitKb || ''} onChange={(e) => setLimitKb(Math.max(0, Math.round(+e.target.value || 0)))} aria-label="Size limit in KB" />
              <span className="text-sm text-muted">KB {out === 'jpg' && pages.length > 1 ? 'in total' : ''}</span>
            </div>
          )}
        </div>
        <button className="btn btn-primary w-full py-3 text-base" disabled={!!busy || (limit && limitKb < 20)} onClick={exportAll}>
          {busy ?? `Download ${out === 'pdf' ? 'PDF' : pages.length > 1 ? 'JPGs' : 'JPG'} (${pages.length} page${pages.length > 1 ? 's' : ''})`}
        </button>
        {result && <p className="pop font-mono text-xs text-muted">{result}</p>}
      </aside>
    </div>
  );
}
