import { useEffect, useRef, useState } from 'react';
import DropZone from '../DropZone';
import SortList from '../SortList';
import { Segmented, Slider } from '../controls';
import type { ToolProps } from '../ToolApp';
import { decodeToBitmap } from '../../lib/decode';
import { downloadBlob, formatBytes } from '../../lib/files';

interface Pic {
  id: string;
  name: string;
  bmp: ImageBitmap;
  thumb: string;
}

type Shape = '1:1' | '4:5' | '16:9' | '9:16';
const SHAPE: Record<Shape, number> = { '1:1': 1, '4:5': 4 / 5, '16:9': 16 / 9, '9:16': 9 / 16 };

interface Settings {
  shape: Shape;
  /** 0 = automatic */
  cols: number;
  gap: number;
  radius: number;
  bg: string;
}

const MAX = 25;
let seq = 0;

/** Rows of cells; the last row's pictures stretch to fill the width so there is never a hole. */
export function rowsFor(n: number, cols: number, aspect: number) {
  const c = cols || Math.max(1, Math.min(n, Math.round(Math.sqrt(n * aspect))));
  const rows: number[] = [];
  for (let left = n; left > 0; left -= c) rows.push(Math.min(c, left));
  return rows;
}

function draw(c: HTMLCanvasElement, pics: Pic[], s: Settings, long: number) {
  const a = SHAPE[s.shape];
  const W = Math.round(a >= 1 ? long : long * a);
  const H = Math.round(a >= 1 ? long / a : long);
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  g.fillStyle = s.bg;
  g.fillRect(0, 0, W, H);
  if (!pics.length) return;
  const gap = (Math.min(W, H) * s.gap) / 100;
  const rows = rowsFor(pics.length, s.cols, W / H);
  const ch = (H - gap * (rows.length + 1)) / rows.length;
  g.imageSmoothingQuality = 'high';
  let i = 0;
  rows.forEach((k, r) => {
    const cw = (W - gap * (k + 1)) / k;
    for (let j = 0; j < k; j++, i++) {
      const { bmp } = pics[i];
      const x = gap + j * (cw + gap);
      const y = gap + r * (ch + gap);
      // Cover: fill the cell, crop the overflow evenly from both sides.
      const k2 = Math.max(cw / bmp.width, ch / bmp.height);
      const sw = cw / k2;
      const sh = ch / k2;
      g.save();
      g.beginPath();
      g.roundRect(x, y, cw, ch, (Math.min(cw, ch) * s.radius) / 100);
      g.clip();
      g.drawImage(bmp, (bmp.width - sw) / 2, (bmp.height - sh) / 2, sw, sh, x, y, cw, ch);
      g.restore();
    }
  });
}

export default function CollageTool({ tool, initialFiles }: ToolProps) {
  const [pics, setPics] = useState<Pic[]>([]);
  const [s, setS] = useState<Settings>({ shape: '1:1', cols: 0, gap: 1.5, radius: 0, bg: '#ffffff' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const set = <K extends keyof Settings>(k: K) => (v: Settings[K]) => setS((o) => ({ ...o, [k]: v }));

  const add = async (files: File[]) => {
    setError(null);
    const room = MAX - pics.length;
    if (files.length > room) setError(`Up to ${MAX} pictures per collage; the extra ${files.length - room} were left out.`);
    const fresh: Pic[] = [];
    for (const f of files.slice(0, Math.max(0, room))) {
      try {
        const full = await decodeToBitmap(f);
        // Collages are at most 2400 px wide: keep each picture at a size that still looks sharp there.
        const k = Math.min(1, 1800 / Math.max(full.width, full.height));
        const bmp = k < 1 ? await createImageBitmap(full, { resizeWidth: Math.round(full.width * k), resizeHeight: Math.round(full.height * k), resizeQuality: 'high' }) : full;
        if (bmp !== full) full.close();
        const t = new OffscreenCanvas(96, 96);
        const tk = Math.max(96 / bmp.width, 96 / bmp.height);
        t.getContext('2d')!.drawImage(bmp, (96 - bmp.width * tk) / 2, (96 - bmp.height * tk) / 2, bmp.width * tk, bmp.height * tk);
        fresh.push({ id: `c${++seq}`, name: f.name, bmp, thumb: URL.createObjectURL(await t.convertToBlob({ type: 'image/jpeg', quality: 0.8 })) });
      } catch (e) {
        setError(`${f.name}: ${(e as Error).message}`);
      }
    }
    setPics((ps) => [...ps, ...fresh]);
  };

  useEffect(() => {
    if (initialFiles.length) add(initialFiles);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (canvas.current) draw(canvas.current, pics, s, 1000);
    setResult(null);
  }, [pics, s]);

  const download = async () => {
    setBusy(true);
    try {
      const c = document.createElement('canvas');
      draw(c, pics, s, 2400);
      const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Export failed'))), 'image/jpeg', 0.92));
      downloadBlob(blob, `collage-${pics.length}.jpg`);
      setResult(`${c.width}×${c.height} · ${formatBytes(blob.size)}`);
      c.width = c.height = 0;
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const maxCols = Math.min(6, Math.max(1, pics.length));

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="space-y-4">
        <DropZone accept={tool.accepts} multiple onFiles={add} compact={pics.length > 0} />
        {pics.length > 0 && (
          <div className="panel p-4">
            <div className="grid place-items-center rounded-xl bg-line/40 p-3">
              <canvas
                ref={canvas}
                aria-label={`Collage of ${pics.length} pictures`}
                className="block h-auto max-h-[62vh] w-auto max-w-full shadow-sm"
                style={{ aspectRatio: String(SHAPE[s.shape]) }}
              />
            </div>
          </div>
        )}
        {pics.length > 0 && (
          <SortList
            items={pics}
            onChange={(next) => {
              // Rows removed by the list's x button free their thumbnails.
              pics.filter((p) => !next.includes(p)).forEach((p) => URL.revokeObjectURL(p.thumb));
              setPics(next);
            }}
            label={(p) => p.name}
            render={(p) => (
              <div className="flex min-w-0 items-center gap-3">
                <img src={p.thumb} alt="" width={40} height={40} className="h-10 w-10 shrink-0 rounded object-cover" />
                <span className="min-w-0 flex-1 truncate text-sm">{p.name}</span>
              </div>
            )}
          />
        )}
        {error && <p className="pop text-sm text-bad">{error}</p>}
      </div>
      <aside className="panel h-fit space-y-5 p-5">
        <Segmented
          label="Shape"
          value={s.shape}
          onChange={set('shape')}
          options={[
            ['1:1', 'Square'],
            ['4:5', '4:5'],
            ['16:9', '16:9'],
            ['9:16', 'Story'],
          ]}
        />
        <label className="block">
          <span className="label mb-2 block">Columns</span>
          <select className="field" value={s.cols} onChange={(e) => set('cols')(+e.target.value)}>
            <option value={0}>Automatic</option>
            {Array.from({ length: maxCols }, (_, i) => (
              <option key={i + 1} value={i + 1}>
                {i + 1}
              </option>
            ))}
          </select>
        </label>
        <Slider label="Spacing" value={s.gap} min={0} max={6} step={0.5} suffix="%" onChange={set('gap')} />
        <Slider label="Rounded corners" value={s.radius} min={0} max={20} suffix="%" onChange={set('radius')} />
        <div>
          <p className="label mb-2">Background</p>
          <div className="flex items-center gap-2">
            {['#ffffff', '#111111', '#f3e9dc'].map((c) => (
              <button
                key={c}
                aria-label={`Background ${c}`}
                aria-pressed={s.bg === c}
                onClick={() => set('bg')(c)}
                className={`h-10 w-10 rounded-full border-2 ${s.bg === c ? 'border-accent' : 'border-line'}`}
                style={{ background: c }}
              />
            ))}
            <label className="relative grid h-10 w-10 cursor-pointer place-items-center rounded-full border-2 border-line text-xs text-muted" title="Pick a colour">
              <input type="color" value={s.bg} onChange={(e) => set('bg')(e.target.value)} className="absolute inset-0 h-full w-full cursor-pointer opacity-0" aria-label="Pick a background colour" />
              ⋯
            </label>
          </div>
        </div>
        <button className="btn btn-primary w-full py-3 text-base" disabled={pics.length < 2 || busy} onClick={download}>
          {busy ? 'Making…' : pics.length < 2 ? 'Add at least 2 pictures' : 'Download collage (JPG)'}
        </button>
        {result && <p className="pop text-sm text-good">✓ Downloaded · {result}</p>}
      </aside>
    </div>
  );
}
