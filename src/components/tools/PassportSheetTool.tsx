import { useEffect, useMemo, useRef, useState } from 'react';
import DropZone from '../DropZone';
import FrameCrop, { initialRect, type Rect } from '../FrameCrop';
import { Segmented, Slider } from '../controls';
import type { ToolProps } from '../ToolApp';
import { assertSize, decodeToBitmap } from '../../lib/decode';
import { loadPdfLib, MM } from '../../lib/pdf';
import { baseName, downloadBlob, formatBytes } from '../../lib/files';

const SIZES = {
  passport: { w: 35, h: 45, label: '3.5 × 4.5 cm', note: 'Indian passport, PAN, Aadhaar update, most forms; also UK and Schengen visas' },
  us: { w: 51, h: 51, label: '2 × 2 in', note: 'US visa and passport, OCI card' },
  stamp: { w: 20, h: 25, label: '2 × 2.5 cm', note: 'Stamp size, for some admit cards and ID cards' },
} as const;
type Size = keyof typeof SIZES;

const SHEETS = {
  '4x6': { w: 101.6, h: 152.4, label: '4 × 6 in photo paper' },
  a4: { w: 210, h: 297, label: 'A4 paper' },
} as const;
type Sheet = keyof typeof SHEETS;

const DPI = 300;
const px = (mm: number) => Math.round((mm / 25.4) * DPI);
const MARGIN = 2.5;
const GAP = 2;

/** How many photos fit, trying the sheet both ways round; picks the bigger count. */
export function layout(sheet: Sheet, size: Size) {
  const s = SHEETS[sheet];
  const p = SIZES[size];
  const fit = (W: number, H: number) => {
    const cols = Math.floor((W - 2 * MARGIN + GAP) / (p.w + GAP));
    const rows = Math.floor((H - 2 * MARGIN + GAP) / (p.h + GAP));
    return { W, H, cols, rows, n: cols * rows };
  };
  const a = fit(s.w, s.h);
  const b = fit(s.h, s.w);
  return b.n > a.n ? b : a;
}

/** The printable sheet at 300 dpi: photos centred in a grid with thin grey cut lines. */
function drawSheet(src: ImageBitmap, rect: Rect, sheet: Sheet, size: Size, count: number, border: boolean) {
  const L = layout(sheet, size);
  const p = SIZES[size];
  const c = document.createElement('canvas');
  c.width = px(L.W);
  c.height = px(L.H);
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  // Downscale the crop once at high quality, then stamp copies of it.
  const one = document.createElement('canvas');
  one.width = px(p.w);
  one.height = px(p.h);
  const o = one.getContext('2d')!;
  o.imageSmoothingQuality = 'high';
  o.drawImage(src, rect.x, rect.y, rect.w, rect.h, 0, 0, one.width, one.height);

  const gridW = L.cols * p.w + (L.cols - 1) * GAP;
  const gridH = L.rows * p.h + (L.rows - 1) * GAP;
  const x0 = (L.W - gridW) / 2;
  const y0 = (L.H - gridH) / 2;
  let drawn = 0;
  for (let r = 0; r < L.rows && drawn < count; r++)
    for (let col = 0; col < L.cols && drawn < count; col++, drawn++) {
      const x = px(x0 + col * (p.w + GAP));
      const y = px(y0 + r * (p.h + GAP));
      g.drawImage(one, x, y);
      if (border) {
        g.strokeStyle = '#b8b8b8';
        g.lineWidth = 2;
        g.strokeRect(x - 1, y - 1, one.width + 2, one.height + 2);
      }
    }
  return c;
}

const toBlob = (c: HTMLCanvasElement) => new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Export failed'))), 'image/jpeg', 0.95));

export default function PassportSheetTool({ tool, initialFiles }: ToolProps) {
  const [file, setFile] = useState<File | null>(null);
  const [bmp, setBmp] = useState<ImageBitmap | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [rect, setRect] = useState<Rect | null>(null);
  const [size, setSize] = useState<Size>('passport');
  const [sheet, setSheet] = useState<Sheet>('4x6');
  const [count, setCount] = useState<number | null>(null);
  const [border, setBorder] = useState(true);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const L = useMemo(() => layout(sheet, size), [sheet, size]);
  const n = Math.min(count ?? L.n, L.n);
  const aspect = SIZES[size].w / SIZES[size].h;

  const load = async (files: File[]) => {
    setError(null);
    setResult(null);
    try {
      const b = await decodeToBitmap(files[0]);
      assertSize(b.width, b.height);
      const k = Math.min(1, 1600 / Math.max(b.width, b.height));
      const c = new OffscreenCanvas(Math.round(b.width * k), Math.round(b.height * k));
      c.getContext('2d')!.drawImage(b, 0, 0, c.width, c.height);
      const u = URL.createObjectURL(await c.convertToBlob({ type: 'image/jpeg', quality: 0.9 }));
      setUrl((old) => (old && URL.revokeObjectURL(old), u));
      setBmp((old) => (old?.close(), b));
      setRect(initialRect(b.width, b.height, aspect, true));
      setFile(files[0]);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  useEffect(() => {
    if (initialFiles.length) load(initialFiles);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A new photo size means a new frame shape.
  useEffect(() => {
    if (bmp) setRect(initialRect(bmp.width, bmp.height, aspect, true));
  }, [bmp, aspect]);

  useEffect(() => setCount(null), [sheet, size]);

  // Sheet preview, debounced while the frame is being dragged.
  useEffect(() => {
    if (!bmp || !rect || Math.abs(rect.w / rect.h - aspect) > 0.001) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      const c = drawSheet(bmp, rect, sheet, size, n, border);
      const s = document.createElement('canvas');
      const k = 900 / Math.max(c.width, c.height);
      s.width = Math.round(c.width * k);
      s.height = Math.round(c.height * k);
      const g = s.getContext('2d')!;
      g.imageSmoothingQuality = 'high';
      g.drawImage(c, 0, 0, s.width, s.height);
      const u = URL.createObjectURL(await toBlob(s));
      setPreview((old) => (old && URL.revokeObjectURL(old), u));
    }, 200);
    setResult(null);
  }, [bmp, rect, sheet, size, n, border, aspect]);

  const name = file ? `${baseName(file.name)}-${SIZES[size].w}x${SIZES[size].h}mm-${sheet}` : 'photos';

  const saveJpg = async () => {
    setBusy('jpg');
    try {
      const blob = await toBlob(drawSheet(bmp!, rect!, sheet, size, n, border));
      downloadBlob(blob, `${name}.jpg`);
      setResult(`${n} photos · ${formatBytes(blob.size)} · print at 300 dpi`);
    } finally {
      setBusy(null);
    }
  };

  const savePdf = async () => {
    setBusy('pdf');
    try {
      const { PDFDocument } = await loadPdfLib();
      const doc = await PDFDocument.create();
      const img = await doc.embedJpg(await (await toBlob(drawSheet(bmp!, rect!, sheet, size, n, border))).arrayBuffer());
      // The page is exactly the paper size, so “actual size” printing gives true millimetres.
      const page = doc.addPage([L.W * MM, L.H * MM]);
      page.drawImage(img, { x: 0, y: 0, width: L.W * MM, height: L.H * MM });
      const blob = new Blob([(await doc.save()) as BlobPart], { type: 'application/pdf' });
      downloadBlob(blob, `${name}.pdf`);
      setResult(`${n} photos · ${formatBytes(blob.size)} · print at “Actual size”`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="space-y-4">
        <DropZone accept={tool.accepts} multiple={false} onFiles={load} compact={!!file} />
        {file && url && bmp && rect && Math.abs(rect.w / rect.h - aspect) < 0.001 && (
          <div className="grid gap-4 xl:grid-cols-2">
            <div className="panel p-4">
              <p className="label mb-3">1 · Frame the face</p>
              <FrameCrop src={url} imgW={bmp.width} imgH={bmp.height} aspect={aspect} rect={rect} onChange={setRect} faceGuide />
            </div>
            <div className="panel p-4">
              <p className="label mb-3">2 · Your sheet</p>
              <div className="grid place-items-center rounded-xl bg-line/40 p-3">
                {preview ? (
                  <img src={preview} alt={`Print sheet with ${n} photos`} className="fade-in max-h-[60vh] w-auto max-w-full border border-line bg-white shadow-sm" style={{ aspectRatio: `${L.W} / ${L.H}` }} />
                ) : (
                  <div className="w-full max-w-xs animate-pulse rounded bg-line/60" style={{ aspectRatio: `${L.W} / ${L.H}` }} />
                )}
              </div>
            </div>
          </div>
        )}
        {error && <p className="pop text-sm text-bad">{error}</p>}
      </div>
      <aside className="panel h-fit space-y-5 p-5">
        <div>
          <p className="label mb-2">Photo size</p>
          <div role="radiogroup" aria-label="Photo size" className="space-y-1.5">
            {(Object.keys(SIZES) as Size[]).map((k) => (
              <button
                key={k}
                role="radio"
                aria-checked={size === k}
                onClick={() => setSize(k)}
                className={`block w-full rounded-lg border px-3 py-2 text-left transition-colors ${size === k ? 'border-ink bg-card' : 'border-line hover:border-muted'}`}
              >
                <span className="block text-sm font-medium tabular-nums">{SIZES[k].label}</span>
                <span className="block text-xs text-muted">{SIZES[k].note}</span>
              </button>
            ))}
          </div>
        </div>
        <Segmented
          label="Print on"
          value={sheet}
          onChange={setSheet}
          options={[
            ['4x6', '4 × 6 in'],
            ['a4', 'A4'],
          ]}
        />
        {L.n > 1 && <Slider label="Photos on the sheet" value={n} min={1} max={L.n} onChange={setCount} />}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-[var(--color-accent)]" checked={border} onChange={(e) => setBorder(e.target.checked)} />
          Thin cut lines
        </label>
        <div className="grid gap-2">
          <button className="btn btn-primary py-3 text-base" disabled={!rect || !!busy} onClick={saveJpg}>
            {busy === 'jpg' ? 'Making…' : file ? 'Download sheet (JPG)' : 'Add a photo'}
          </button>
          <button className="btn py-2.5" disabled={!rect || !!busy} onClick={savePdf}>
            {busy === 'pdf' ? 'Making…' : 'Download as PDF'}
          </button>
        </div>
        {result && <p className="pop text-sm text-good">✓ Downloaded · {result}</p>}
        <p className="text-xs text-muted [text-wrap:pretty]">
          Photo shops print a 4 × 6 sheet for a few rupees. Ask for no resizing. Need a white background? Run the photo through{' '}
          <a href="/remove-background" className="underline underline-offset-2 hover:text-ink">
            Remove background
          </a>{' '}
          first.
        </p>
      </aside>
    </div>
  );
}
