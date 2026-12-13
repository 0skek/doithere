import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import DropZone from '../DropZone';
import { FormatSelect, Segmented, Slider } from '../controls';
import type { ToolProps } from '../ToolApp';
import { makeSampleImage } from '../../lib/sample';
import { assertSize, decodeToBitmap } from '../../lib/decode';
import { encodeImage } from '../../lib/imageClient';
import { FORMAT_EXT, FORMAT_MIME, downloadBlob, formatBytes, formatFromMime, withExt, type OutFormat } from '../../lib/files';

type Mode = 'black' | 'pixel' | 'blur';

/** Fractions of the image (0-1), so the screen copy and the full-size one agree. */
interface Box {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  mode: Mode;
}

const MODE_LABEL: Record<Mode, string> = { black: 'Black box', pixel: 'Pixelate', blur: 'Blur' };
let seq = 0;

/** Draw the picture with every box applied. `strength` is a percent of the longer side. */
export function paint(g: CanvasRenderingContext2D, src: CanvasImageSource, W: number, H: number, boxes: Box[], strength: number) {
  g.drawImage(src, 0, 0, W, H);
  const unit = (Math.max(W, H) * strength) / 100;
  for (const b of boxes) {
    const x = Math.round(b.x * W);
    const y = Math.round(b.y * H);
    const w = Math.max(1, Math.round(b.w * W));
    const h = Math.max(1, Math.round(b.h * H));
    if (b.mode === 'black') {
      g.fillStyle = '#000';
      g.fillRect(x, y, w, h);
      continue;
    }
    // Canvas filters are missing on older Safari; pixelate instead of leaving the area clear.
    if (b.mode === 'blur' && 'filter' in g) {
      g.save();
      g.beginPath();
      g.rect(x, y, w, h);
      g.clip();
      const r = Math.max(2, unit / 2);
      g.filter = `blur(${r}px)`;
      // Only the box plus a margin the blur can reach, so 48 MP photos stay quick.
      const m = Math.ceil(r * 3);
      const rx = Math.max(0, x - m);
      const ry = Math.max(0, y - m);
      const rw = Math.min(g.canvas.width - rx, w + 2 * m);
      const rh = Math.min(g.canvas.height - ry, h + 2 * m);
      // Two passes: one blur of a big radius still shows edges through.
      g.drawImage(g.canvas, rx, ry, rw, rh, rx, ry, rw, rh);
      g.drawImage(g.canvas, rx, ry, rw, rh, rx, ry, rw, rh);
      g.restore();
      continue;
    }
    const block = Math.max(4, unit);
    const sw = Math.max(1, Math.round(w / block));
    const sh = Math.max(1, Math.round(h / block));
    const tiny = new OffscreenCanvas(sw, sh);
    const t = tiny.getContext('2d')!;
    t.imageSmoothingQuality = 'high';
    t.drawImage(g.canvas, x, y, w, h, 0, 0, sw, sh);
    g.save();
    g.imageSmoothingEnabled = false;
    g.drawImage(tiny, 0, 0, sw, sh, x, y, w, h);
    g.restore();
  }
}

export default function RedactTool({ tool, initialFiles }: ToolProps) {
  const [file, setFile] = useState<File | null>(null);
  const [bmp, setBmp] = useState<ImageBitmap | null>(null);
  const [boxes, setBoxes] = useState<Box[]>([]);
  const [mode, setMode] = useState<Mode>('black');
  const [strength, setStrength] = useState(3);
  const [selected, setSelected] = useState<string | null>(null);
  const [format, setFormat] = useState<OutFormat | 'auto'>('auto');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const small = useRef<HTMLCanvasElement | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<{ kind: 'new' | 'move' | 'size'; id: string; sx: number; sy: number; start: Box } | null>(null);

  const load = async (files: File[]) => {
    const f = files[0];
    setError(null);
    setResult(null);
    try {
      const b = await decodeToBitmap(f);
      assertSize(b.width, b.height);
      // A screen-sized copy keeps the live preview fast on 48 MP photos.
      const k = Math.min(1, 1600 / Math.max(b.width, b.height));
      const c = document.createElement('canvas');
      c.width = Math.round(b.width * k);
      c.height = Math.round(b.height * k);
      c.getContext('2d')!.drawImage(b, 0, 0, c.width, c.height);
      small.current = c;
      setBmp((old) => (old?.close(), b));
      setFile(f);
      setBoxes([]);
      setSelected(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  useEffect(() => {
    if (initialFiles.length) load(initialFiles);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const c = canvas.current;
    const s = small.current;
    if (!c || !s || !bmp) return;
    c.width = s.width;
    c.height = s.height;
    paint(c.getContext('2d')!, s, s.width, s.height, boxes, strength);
  }, [bmp, boxes, strength]);

  useEffect(() => setResult(null), [boxes, strength, format]);

  const frac = (e: RPointerEvent) => {
    const r = stage.current!.getBoundingClientRect();
    return { fx: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), fy: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) };
  };

  const startNew = (e: RPointerEvent) => {
    e.preventDefault();
    stage.current!.setPointerCapture(e.pointerId);
    const { fx, fy } = frac(e);
    const b: Box = { id: `b${++seq}`, x: fx, y: fy, w: 0, h: 0, mode };
    setBoxes((bs) => [...bs, b]);
    setSelected(b.id);
    drag.current = { kind: 'new', id: b.id, sx: fx, sy: fy, start: b };
  };

  const grab = (b: Box, kind: 'move' | 'size') => (e: RPointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    stage.current!.setPointerCapture(e.pointerId);
    setSelected(b.id);
    const { fx, fy } = frac(e);
    drag.current = { kind, id: b.id, sx: fx, sy: fy, start: b };
  };

  const patch = (id: string, p: Partial<Box>) => setBoxes((bs) => bs.map((b) => (b.id === id ? { ...b, ...p } : b)));

  const move = (e: RPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const { fx, fy } = frac(e);
    const s = d.start;
    if (d.kind === 'new') patch(d.id, { x: Math.min(fx, d.sx), y: Math.min(fy, d.sy), w: Math.abs(fx - d.sx), h: Math.abs(fy - d.sy) });
    else if (d.kind === 'move') patch(d.id, { x: Math.max(0, Math.min(1 - s.w, s.x + fx - d.sx)), y: Math.max(0, Math.min(1 - s.h, s.y + fy - d.sy)) });
    else patch(d.id, { w: Math.max(0.01, Math.min(1 - s.x, s.w + fx - d.sx)), h: Math.max(0.01, Math.min(1 - s.y, s.h + fy - d.sy)) });
  };

  const up = () => {
    const d = drag.current;
    drag.current = null;
    // A click without a drag isn't a box.
    if (d?.kind === 'new') setBoxes((bs) => bs.filter((b) => b.id !== d.id || (b.w > 0.008 && b.h > 0.008)));
  };

  const remove = (id: string) => {
    setBoxes((bs) => bs.filter((b) => b.id !== id));
    setSelected(null);
  };

  const key = (b: Box) => (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 0.02 : 0.004;
    const m: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (m[e.key]) {
      e.preventDefault();
      patch(b.id, { x: Math.max(0, Math.min(1 - b.w, b.x + m[e.key][0])), y: Math.max(0, Math.min(1 - b.h, b.y + m[e.key][1])) });
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      remove(b.id);
    }
  };

  const out: OutFormat = format === 'auto' ? formatFromMime(file?.type ?? 'image/jpeg') : format;
  const sel = boxes.find((b) => b.id === selected);

  const download = async () => {
    if (!bmp || !file) return;
    setBusy(true);
    setError(null);
    try {
      const c = document.createElement('canvas');
      c.width = bmp.width;
      c.height = bmp.height;
      const g = c.getContext('2d', { willReadFrequently: true })!;
      if (out === 'jpeg') {
        g.fillStyle = '#fff';
        g.fillRect(0, 0, c.width, c.height);
      }
      paint(g, bmp, c.width, c.height, boxes, strength);
      const buf = await encodeImage(g.getImageData(0, 0, c.width, c.height), out, 90);
      c.width = c.height = 0;
      const blob = new Blob([buf], { type: FORMAT_MIME[out] });
      downloadBlob(blob, withExt(file.name, FORMAT_EXT[out], '-redacted'));
      setResult(`${boxes.length} area${boxes.length > 1 ? 's' : ''} hidden · ${formatBytes(blob.size)}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const pct = (v: number) => `${v * 100}%`;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="space-y-4">
        <DropZone accept={tool.accepts} multiple={false} onFiles={load} compact={!!file} sample={makeSampleImage} />
        {file && bmp && (
          <div className="panel p-4">
            <p className="mb-3 text-sm text-muted">{boxes.length ? 'Drag on the picture to hide more. Select an area to move, resize or remove it.' : 'Drag across the part you want to hide.'}</p>
            <div className="grid place-items-center rounded-xl bg-line/40 p-3">
              <div
                ref={stage}
                className="relative touch-none select-none cursor-crosshair"
                style={{ width: `min(100%, calc(66vh * ${bmp.width / bmp.height}))`, aspectRatio: `${bmp.width} / ${bmp.height}` }}
                onPointerDown={startNew}
                onPointerMove={move}
                onPointerUp={up}
                onPointerCancel={up}
              >
                <canvas ref={canvas} aria-label="Your picture with hidden areas applied" className="block h-full w-full" />
                {boxes.map((b) => {
                  const on = b.id === selected;
                  return (
                    <div
                      key={b.id}
                      role="button"
                      tabIndex={0}
                      aria-label={`${MODE_LABEL[b.mode]} area. Arrow keys move it, Delete removes it.`}
                      onPointerDown={grab(b, 'move')}
                      onKeyDown={key(b)}
                      onFocus={() => setSelected(b.id)}
                      className={`absolute cursor-move outline-none ${on ? 'ring-2 ring-accent' : 'ring-1 ring-white/70 hover:ring-accent'}`}
                      style={{ left: pct(b.x), top: pct(b.y), width: pct(b.w), height: pct(b.h) }}
                    >
                      {on && drag.current?.kind !== 'new' && (
                        <>
                          <button
                            aria-label="Remove this area"
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={() => remove(b.id)}
                            className="absolute -top-3 -right-3 grid h-7 w-7 place-items-center rounded-full border-2 border-white bg-bad text-sm leading-none text-white shadow"
                          >
                            ×
                          </button>
                          <span aria-hidden="true" onPointerDown={grab(b, 'size')} className="absolute -right-5 -bottom-5 grid h-10 w-10 cursor-nwse-resize place-items-center">
                            <span className="h-4 w-4 rounded-full border-2 border-white bg-accent shadow" />
                          </span>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
        {error && <p className="pop text-sm text-bad">{error}</p>}
      </div>
      <aside className="panel h-fit space-y-5 p-5">
        <Segmented
          label={sel ? 'Selected area' : 'New areas'}
          value={sel ? sel.mode : mode}
          onChange={(m) => (sel ? patch(sel.id, { mode: m }) : setMode(m))}
          options={[
            ['black', 'Black box'],
            ['pixel', 'Pixelate'],
            ['blur', 'Blur'],
          ]}
        />
        {(sel ? sel.mode : mode) === 'blur' ? (
          <p className="-mt-3 text-xs text-warn">Blurred text can sometimes be read back. For card numbers and IDs, use Black box.</p>
        ) : (
          <p className="-mt-3 text-xs text-muted">{(sel ? sel.mode : mode) === 'black' ? 'Safest for numbers, names and addresses.' : 'Good for faces and number plates.'}</p>
        )}
        {boxes.some((b) => b.mode !== 'black') && <Slider label="Strength" value={strength} min={1} max={8} step={0.5} suffix="%" onChange={setStrength} ends={['Light', 'Heavy']} />}
        <FormatSelect value={format} onChange={setFormat} allowAuto />
        <button className="btn btn-primary w-full py-3 text-base" disabled={!boxes.length || busy} onClick={download}>
          {busy ? 'Saving…' : !file ? 'Add an image' : boxes.length ? 'Download image' : 'Mark an area first'}
        </button>
        {result && <p className="pop text-sm text-good">✓ Downloaded · {result}</p>}
        <p className="text-xs text-muted">The saved image is drawn fresh, so hidden areas can’t be undone, and location and camera data are left out.</p>
      </aside>
    </div>
  );
}
