import { useEffect, useRef, useState } from 'react';
import DropZone from '../DropZone';
import type { ToolProps } from '../ToolApp';
import { Segmented } from '../controls';
import { assertSize, decodeToBitmap } from '../../lib/decode';
import { encodeInRange } from '../../lib/imageClient';
import { cleanPaper } from '../../lib/enhance';
import { downloadBlob, formatBytes } from '../../lib/files';
import { byteWindow } from '../../lib/exam';

type Slot = 'photo' | 'sign';
type Layout = 'stack' | 'side';

interface Pic {
  file: File;
  bmp: ImageBitmap;
  url: string;
}

interface Settings {
  layout: Layout;
  width: number;
  minKb: number;
  maxKb: number;
  text: boolean;
  name: string;
  date: string;
  clean: boolean;
}

const todayDmy = () => new Date().toLocaleDateString('en-GB').replace(/\//g, '-');

async function toPic(file: File): Promise<Pic> {
  const bmp = await decodeToBitmap(file);
  assertSize(bmp.width, bmp.height);
  const c = new OffscreenCanvas(Math.min(bmp.width, 600), Math.round((Math.min(bmp.width, 600) / bmp.width) * bmp.height));
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  return { file, bmp, url: URL.createObjectURL(await c.convertToBlob({ type: 'image/jpeg', quality: 0.85 })) };
}

/** Draw `src` to fill the box (cover). `bias` 0 = keep top, 0.5 = centre. */
function cover(g: CanvasRenderingContext2D, src: ImageBitmap, x: number, y: number, w: number, h: number, bias = 0.3) {
  const s = Math.max(w / src.width, h / src.height);
  const sw = w / s;
  const sh = h / s;
  g.drawImage(src, (src.width - sw) / 2, (src.height - sh) * bias, sw, sh, x, y, w, h);
}

/** Draw `src` inside the box (contain), centred. */
function contain(g: CanvasRenderingContext2D, src: CanvasImageSource & { width: number; height: number }, x: number, y: number, w: number, h: number) {
  const s = Math.min(w / src.width, h / src.height);
  const dw = src.width * s;
  const dh = src.height * s;
  g.drawImage(src, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

/** Signature with whitened paper, as a canvas. */
function signatureCanvas(bmp: ImageBitmap, clean: boolean) {
  const c = document.createElement('canvas');
  const k = Math.min(1, 1200 / bmp.width);
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, 0, 0, c.width, c.height);
  if (clean) g.putImageData(cleanPaper(g.getImageData(0, 0, c.width, c.height)), 0, 0);
  return c;
}

export function compose(photo: ImageBitmap, sign: ImageBitmap, s: Settings): ImageData {
  const W = s.width;
  const textH = s.text && (s.name.trim() || s.date.trim()) ? Math.round(W * 0.2) : 0;
  const sig = signatureCanvas(sign, s.clean);
  let H: number;
  const c = document.createElement('canvas');
  if (s.layout === 'stack') {
    const ph = Math.round(W * (4.5 / 3.5));
    const sh = Math.round(W * 0.35);
    H = ph + textH + sh;
    c.width = W;
    c.height = H;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, W, H);
    cover(g, photo, 0, 0, W, ph);
    if (textH) drawText(g, s, 0, ph, W, textH);
    const pad = Math.round(W * 0.06);
    contain(g, sig, pad, ph + textH + pad * 0.5, W - pad * 2, sh - pad);
    g.strokeStyle = '#d0d0d0';
    g.lineWidth = 1;
    g.strokeRect(0.5, 0.5, W - 1, H - 1);
    return g.getImageData(0, 0, W, H);
  }
  // Side by side: photo (with text under it) on the left, signature on the right.
  const pw = Math.round(W * 0.42);
  const ph = Math.round(pw * (4.5 / 3.5));
  H = ph + textH;
  c.width = W;
  c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, W, H);
  cover(g, photo, 0, 0, pw, ph);
  if (textH) drawText(g, s, 0, ph, pw, textH);
  const pad = Math.round(W * 0.04);
  contain(g, sig, pw + pad, pad, W - pw - pad * 2, H - pad * 2);
  g.strokeStyle = '#d0d0d0';
  g.strokeRect(0.5, 0.5, W - 1, H - 1);
  return g.getImageData(0, 0, W, H);
}

function drawText(g: CanvasRenderingContext2D, s: Settings, x: number, y: number, w: number, h: number) {
  const lines = [s.name.trim(), s.date.trim()].filter(Boolean);
  g.fillStyle = '#000';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const lh = h / (lines.length + 0.6);
  lines.forEach((t, i) => {
    let px = Math.round(lh * 0.72);
    do {
      g.font = `600 ${px}px Arial, Helvetica, sans-serif`;
      px--;
    } while (g.measureText(t).width > w * 0.92 && px > 6);
    g.fillText(t, x + w / 2, y + lh * (i + 0.8));
  });
}

function SlotCard({ label, pic, onPick, onClear }: { label: string; pic?: Pic; onPick: (f: File) => void; onClear: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="rounded-xl border border-line p-3">
      <p className="label">{label}</p>
      <button
        type="button"
        onClick={() => input.current?.click()}
        className="mt-2 grid h-36 w-full place-items-center overflow-hidden rounded-lg bg-paper transition-colors hover:bg-line/40"
      >
        {pic ? <img src={pic.url} alt="" className="max-h-full max-w-full object-contain" /> : <span className="text-sm text-muted">+ Choose {label.toLowerCase()}</span>}
      </button>
      {pic && (
        <div className="mt-2 flex justify-between text-xs text-muted">
          <span className="truncate">{pic.file.name}</span>
          <button className="underline underline-offset-2 hover:text-bad" onClick={onClear}>
            Remove
          </button>
        </div>
      )}
      <input
        ref={input}
        type="file"
        accept="image/*,.heic,.heif"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onPick(f);
          e.target.value = '';
        }}
      />
    </div>
  );
}

export default function MergeTool({ tool, initialFiles }: ToolProps) {
  const [pics, setPics] = useState<Partial<Record<Slot, Pic>>>({});
  const [s, setS] = useState<Settings>({ layout: 'stack', width: 350, minKb: 0, maxKb: 100, text: false, name: '', date: todayDmy(), clean: true });
  const [out, setOut] = useState<{ blob: Blob; url: string; w: number; h: number; tooBig: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const picsRef = useRef(pics);
  picsRef.current = pics;

  const put = async (slot: Slot, file: File) => {
    setError(null);
    try {
      const pic = await toPic(file);
      setPics((p) => {
        const old = p[slot];
        if (old) {
          old.bmp.close();
          URL.revokeObjectURL(old.url);
        }
        return { ...p, [slot]: pic };
      });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  // Dropped files fill the empty slots in order: photo first, then signature.
  const add = async (files: File[]) => {
    const free: Slot[] = (['photo', 'sign'] as Slot[]).filter((k) => !picsRef.current[k]);
    const order = free.length ? free : (['photo', 'sign'] as Slot[]);
    for (let i = 0; i < Math.min(files.length, order.length); i++) await put(order[i], files[i]);
  };

  useEffect(() => {
    if (initialFiles.length) add(initialFiles);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const gen = useRef(0);
  const valid = s.width >= 100 && s.width <= 2000 && s.maxKb > s.minKb;
  useEffect(() => {
    const { photo, sign } = pics;
    if (!photo || !sign || !valid) return setOut(null);
    const mine = ++gen.current;
    setBusy(true);
    const t = setTimeout(async () => {
      try {
        const img = compose(photo.bmp, sign.bmp, s);
        const { w, h } = { w: img.width, h: img.height };
        const { min, max } = byteWindow(s.minKb, s.maxKb);
        const r = await encodeInRange(img, min, max);
        if (mine !== gen.current) return;
        const blob = new Blob([r.buffer], { type: 'image/jpeg' });
        setOut((o) => {
          if (o) URL.revokeObjectURL(o.url);
          return { blob, url: URL.createObjectURL(blob), w, h, tooBig: r.status === 'too-big' };
        });
      } catch (e) {
        if (mine === gen.current) setError((e as Error).message);
      } finally {
        if (mine === gen.current) setBusy(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [pics, s, valid]);

  const num = (k: 'width' | 'minKb' | 'maxKb') => (e: React.ChangeEvent<HTMLInputElement>) => setS({ ...s, [k]: Math.max(0, Math.round(+e.target.value || 0)) });

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="space-y-4">
        <DropZone accept={tool.accepts} multiple onFiles={add} compact={!!(pics.photo || pics.sign)} />
        <div className="panel grid grid-cols-2 gap-3 p-3 sm:p-4">
          <SlotCard label="Photo" pic={pics.photo} onPick={(f) => put('photo', f)} onClear={() => setPics(({ photo, ...rest }) => (photo && (photo.bmp.close(), URL.revokeObjectURL(photo.url)), rest))} />
          <SlotCard label="Signature" pic={pics.sign} onPick={(f) => put('sign', f)} onClear={() => setPics(({ sign, ...rest }) => (sign && (sign.bmp.close(), URL.revokeObjectURL(sign.url)), rest))} />
          {pics.photo && pics.sign && (
            <button className="btn col-span-2" onClick={() => setPics({ photo: pics.sign, sign: pics.photo })}>
              ⇅ Swap photo and signature
            </button>
          )}
        </div>
        {error && <p className="pop text-sm text-bad">{error}</p>}
      </div>

      <aside className="panel h-fit space-y-5 p-4 sm:p-5">
        <Segmented
          label="Layout"
          value={s.layout}
          options={[
            ['stack', 'Photo above'],
            ['side', 'Side by side'],
          ]}
          onChange={(layout) => setS({ ...s, layout, width: layout === 'side' ? Math.max(s.width, 500) : s.width })}
        />
        <div className="grid grid-cols-3 gap-2">
          <label>
            <span className="label mb-1 block">Width px</span>
            <input type="number" inputMode="numeric" className="field font-mono" value={s.width || ''} onChange={num('width')} />
          </label>
          <label>
            <span className="label mb-1 block">Min KB</span>
            <input type="number" inputMode="numeric" className="field font-mono" value={s.minKb || ''} placeholder="0" onChange={num('minKb')} />
          </label>
          <label>
            <span className="label mb-1 block">Max KB</span>
            <input type="number" inputMode="numeric" className="field font-mono" value={s.maxKb || ''} onChange={num('maxKb')} />
          </label>
        </div>
        {!valid && <p className="text-sm text-bad">Width 100–2000 px, and max KB above min KB.</p>}
        <div className="space-y-3">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={s.text} onChange={(e) => setS({ ...s, text: e.target.checked })} className="accent-[var(--color-accent)]" />
            Name and date under the photo
          </label>
          {s.text && (
            <div className="grid grid-cols-[1fr_8rem] gap-2">
              <input className="field" placeholder="Your name" value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} aria-label="Name" />
              <input className="field font-mono" placeholder="DD-MM-YYYY" value={s.date} onChange={(e) => setS({ ...s, date: e.target.value })} aria-label="Date" />
            </div>
          )}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={s.clean} onChange={(e) => setS({ ...s, clean: e.target.checked })} className="accent-[var(--color-accent)]" />
            Whiten signature paper
          </label>
        </div>

        <div className="grid min-h-40 place-items-center rounded-lg bg-paper p-3">
          {out ? (
            <img src={out.url} alt="Merged preview" className={`max-h-72 border border-line transition-opacity ${busy ? 'opacity-60' : ''}`} />
          ) : (
            <p className="text-center text-sm text-muted">{pics.photo && pics.sign ? 'Working…' : 'Add a photo and a signature.'}</p>
          )}
        </div>
        {out && (
          <p className={`font-mono text-xs ${out.tooBig ? 'text-bad' : 'text-muted'}`}>
            {out.w}×{out.h} px · {formatBytes(out.blob.size)}
            {out.tooBig && ` — over ${s.maxKb} KB, try a smaller width`}
          </p>
        )}
        <button className="btn btn-primary w-full py-3 text-base" disabled={!out || busy || out.tooBig} onClick={() => out && downloadBlob(out.blob, `photo-signature-${out.w}x${out.h}.jpg`)}>
          Download merged JPG
        </button>
        <p className="text-xs text-muted">Check your form’s notification for the exact layout, size and KB limit.</p>
      </aside>
    </div>
  );
}
