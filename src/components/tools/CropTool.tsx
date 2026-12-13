import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import DropZone from '../DropZone';
import { FormatSelect, Slider, qualityWord } from '../controls';
import type { ToolProps } from '../ToolApp';
import { makeSampleImage } from '../../lib/sample';
import { assertSize, decodeToBitmap } from '../../lib/decode';
import { encodeImage } from '../../lib/imageClient';
import { FORMAT_EXT, FORMAT_MIME, downloadBlob, formatBytes, formatFromMime, withExt, type OutFormat } from '../../lib/files';

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
type Corner = 'nw' | 'ne' | 'sw' | 'se';
type Turn = 0 | 90 | 180 | 270;

const ASPECTS: [string, string, number | null | 'orig'][] = [
  ['free', 'Free', null],
  ['orig', 'Original', 'orig'],
  ['1:1', '1:1', 1],
  ['4:5', '4:5', 4 / 5],
  ['3:4', '3:4', 3 / 4],
  ['4:3', '4:3', 4 / 3],
  ['16:9', '16:9', 16 / 9],
  ['9:16', '9:16', 9 / 16],
];

const MIN = 16;

/** Largest centred rect of an aspect (or the whole picture when free). */
function fullRect(W: number, H: number, aspect: number | null): Rect {
  if (!aspect) return { x: 0, y: 0, w: W, h: H };
  const w = Math.min(W, H * aspect);
  const h = w / aspect;
  return { x: (W - w) / 2, y: (H - h) / 2, w, h };
}

/** Draw the source turned and mirrored onto a new canvas. */
function orient(src: ImageBitmap, turn: Turn, flipH: boolean, flipV: boolean, maxSide = Infinity) {
  const side = turn % 180 ? [src.height, src.width] : [src.width, src.height];
  const k = Math.min(1, maxSide / Math.max(...side));
  const c = document.createElement('canvas');
  c.width = Math.round(side[0] * k);
  c.height = Math.round(side[1] * k);
  const g = c.getContext('2d')!;
  // Canvas transforms apply last-first: the picture is turned, then mirrored as seen on screen.
  g.translate(c.width / 2, c.height / 2);
  g.scale(flipH ? -1 : 1, flipV ? -1 : 1);
  g.rotate((turn * Math.PI) / 180);
  g.drawImage(src, (-src.width * k) / 2, (-src.height * k) / 2, src.width * k, src.height * k);
  return c;
}

/**
 * Free or fixed-aspect crop box. Drag inside to move, any corner to resize;
 * arrow keys move (Shift for bigger steps). Coordinates are image pixels.
 */
function CropBox({ src, W, H, aspect, rect, onChange }: { src: string; W: number; H: number; aspect: number | null; rect: Rect; onChange: (r: Rect) => void }) {
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<{ mode: 'move' | Corner; sx: number; sy: number; start: Rect } | null>(null);
  const scale = () => W / (stage.current?.clientWidth || W);

  const down = (mode: 'move' | Corner) => (e: RPointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    stage.current?.setPointerCapture(e.pointerId);
    drag.current = { mode, sx: e.clientX, sy: e.clientY, start: rect };
  };

  const move = (e: RPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const k = scale();
    const dx = (e.clientX - d.sx) * k;
    const dy = (e.clientY - d.sy) * k;
    const s = d.start;
    if (d.mode === 'move') {
      onChange({ ...s, x: Math.max(0, Math.min(W - s.w, s.x + dx)), y: Math.max(0, Math.min(H - s.h, s.y + dy)) });
      return;
    }
    // The opposite corner stays put; the dragged one follows the pointer.
    const east = d.mode[1] === 'e';
    const south = d.mode[0] === 's';
    const fx = east ? s.x : s.x + s.w;
    const fy = south ? s.y : s.y + s.h;
    const maxW = east ? W - fx : fx;
    const maxH = south ? H - fy : fy;
    let w = Math.max(MIN, (east ? 1 : -1) * ((east ? s.x + s.w : s.x) + dx - fx));
    let h = Math.max(MIN, (south ? 1 : -1) * ((south ? s.y + s.h : s.y) + dy - fy));
    if (aspect) {
      w = Math.min(Math.max(w, h * aspect), maxW, maxH * aspect);
      h = w / aspect;
    } else {
      w = Math.min(w, maxW);
      h = Math.min(h, maxH);
    }
    onChange({ x: east ? fx : fx - w, y: south ? fy : fy - h, w, h });
  };
  const up = () => (drag.current = null);

  const nudge = (e: React.KeyboardEvent) => {
    const step = (e.shiftKey ? 20 : 2) * scale();
    const map: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const m = map[e.key];
    if (!m) return;
    e.preventDefault();
    onChange({ ...rect, x: Math.max(0, Math.min(W - rect.w, rect.x + m[0])), y: Math.max(0, Math.min(H - rect.h, rect.y + m[1])) });
  };

  const pct = (v: number, of: number) => `${(v / of) * 100}%`;
  const handle = (c: Corner) => (
    <span
      key={c}
      onPointerDown={down(c)}
      aria-hidden="true"
      className="absolute h-11 w-11"
      style={{
        [c[0] === 'n' ? 'top' : 'bottom']: -22,
        [c[1] === 'w' ? 'left' : 'right']: -22,
        cursor: c === 'nw' || c === 'se' ? 'nwse-resize' : 'nesw-resize',
      }}
    >
      <span className="absolute inset-3.5 rounded-full border-2 border-white bg-accent shadow" />
    </span>
  );

  return (
    <div className="grid place-items-center rounded-xl bg-[repeating-conic-gradient(var(--color-line)_0_25%,transparent_0_50%)] bg-[length:16px_16px] p-6">
      <div
        ref={stage}
        className="relative touch-none select-none"
        style={{ width: `min(100%, calc(60vh * ${W / H}))` }}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        <img src={src} alt="" draggable={false} className="block w-full" style={{ aspectRatio: `${W} / ${H}` }} />
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div
            className="absolute"
            style={{ left: pct(rect.x, W), top: pct(rect.y, H), width: pct(rect.w, W), height: pct(rect.h, H), boxShadow: '0 0 0 9999px rgb(10 10 8 / 0.55)' }}
          />
        </div>
        <div
          role="slider"
          tabIndex={0}
          aria-label="Crop area. Arrow keys move it."
          aria-valuetext={`${Math.round(rect.w)} by ${Math.round(rect.h)} pixels`}
          onKeyDown={nudge}
          onPointerDown={down('move')}
          className="absolute cursor-move outline-none ring-accent ring-offset-2 focus-visible:ring-2"
          style={{ left: pct(rect.x, W), top: pct(rect.y, H), width: pct(rect.w, W), height: pct(rect.h, H), outline: '1.5px solid #fff' }}
        >
          <span className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,transparent_33.2%,rgb(255_255_255/0.35)_33.3%,transparent_33.5%,transparent_66.5%,rgb(255_255_255/0.35)_66.6%,transparent_66.8%),linear-gradient(to_bottom,transparent_33.2%,rgb(255_255_255/0.35)_33.3%,transparent_33.5%,transparent_66.5%,rgb(255_255_255/0.35)_66.6%,transparent_66.8%)]" />
          {(['nw', 'ne', 'sw', 'se'] as Corner[]).map(handle)}
        </div>
      </div>
    </div>
  );
}

export default function CropTool({ tool, initialFiles }: ToolProps) {
  const [file, setFile] = useState<File | null>(null);
  const [bmp, setBmp] = useState<ImageBitmap | null>(null);
  const [turn, setTurn] = useState<Turn>(0);
  const [flipH, setFlipH] = useState(false);
  const [flipV, setFlipV] = useState(false);
  const [aspectId, setAspectId] = useState('free');
  const [view, setView] = useState<{ url: string; W: number; H: number } | null>(null);
  const [rect, setRect] = useState<Rect>({ x: 0, y: 0, w: 1, h: 1 });
  const [format, setFormat] = useState<OutFormat | 'auto'>('auto');
  const [quality, setQuality] = useState(90);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const load = async (files: File[]) => {
    const f = files[0];
    setError(null);
    setResult(null);
    try {
      const b = await decodeToBitmap(f);
      assertSize(b.width, b.height);
      setBmp((old) => (old?.close(), b));
      setFile(f);
      setTurn(0);
      setFlipH(false);
      setFlipV(false);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  useEffect(() => {
    if (initialFiles.length) load(initialFiles);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const W = bmp ? (turn % 180 ? bmp.height : bmp.width) : 1;
  const H = bmp ? (turn % 180 ? bmp.width : bmp.height) : 1;
  const raw = ASPECTS.find((a) => a[0] === aspectId)![2];
  const aspect = raw === 'orig' ? W / H : raw;

  // A screen-sized copy for the crop view; the full-size one is only made on download.
  useEffect(() => {
    if (!bmp) return;
    let alive = true;
    const c = orient(bmp, turn, flipH, flipV, 1600);
    c.toBlob(
      (b) => {
        if (!alive || !b) return;
        setView((old) => {
          if (old) URL.revokeObjectURL(old.url);
          return { url: URL.createObjectURL(b), W, H };
        });
      },
      'image/jpeg',
      0.88,
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bmp, turn, flipH, flipV]);

  // New picture, turn or aspect → start from the biggest frame that fits.
  useEffect(() => {
    if (bmp) setRect(fullRect(W, H, aspect));
    setResult(null);
  }, [bmp, W, H, aspect]);

  const out: OutFormat = format === 'auto' ? formatFromMime(file?.type ?? 'image/jpeg') : format;
  const cw = Math.max(1, Math.round(rect.w));
  const ch = Math.max(1, Math.round(rect.h));

  const download = async () => {
    if (!bmp || !file) return;
    setBusy(true);
    setError(null);
    try {
      const full = orient(bmp, turn, flipH, flipV);
      const c = document.createElement('canvas');
      c.width = cw;
      c.height = ch;
      const g = c.getContext('2d', { willReadFrequently: true })!;
      if (out === 'jpeg') {
        g.fillStyle = '#fff';
        g.fillRect(0, 0, cw, ch);
      }
      g.drawImage(full, Math.round(rect.x), Math.round(rect.y), cw, ch, 0, 0, cw, ch);
      full.width = full.height = 0;
      const buf = await encodeImage(g.getImageData(0, 0, cw, ch), out, quality);
      const blob = new Blob([buf], { type: FORMAT_MIME[out] });
      downloadBlob(blob, withExt(file.name, FORMAT_EXT[out], '-cropped'));
      setResult(`${cw}×${ch} · ${formatBytes(blob.size)}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setTurn(0);
    setFlipH(false);
    setFlipV(false);
    setAspectId('free');
    setRect(fullRect(bmp!.width, bmp!.height, null));
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="space-y-4">
        <DropZone accept={tool.accepts} multiple={false} onFiles={load} compact={!!file} sample={makeSampleImage} />
        {file && view && view.W === W && view.H === H && (
          <div className="panel p-4">
            <CropBox src={view.url} W={W} H={H} aspect={aspect} rect={rect} onChange={(r) => (setRect(r), setResult(null))} />
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button className="btn h-11" onClick={() => setTurn(((turn + 270) % 360) as Turn)} aria-label="Rotate left">
                ⟲ Left
              </button>
              <button className="btn h-11" onClick={() => setTurn(((turn + 90) % 360) as Turn)} aria-label="Rotate right">
                ⟳ Right
              </button>
              <button className={`btn h-11 ${flipH ? 'border-ink' : ''}`} aria-pressed={flipH} onClick={() => setFlipH(!flipH)}>
                ⇋ Mirror
              </button>
              <button className={`btn h-11 ${flipV ? 'border-ink' : ''}`} aria-pressed={flipV} onClick={() => setFlipV(!flipV)}>
                ⇵ Flip
              </button>
              <button className="btn h-11 ml-auto" onClick={reset}>
                Reset
              </button>
            </div>
          </div>
        )}
        {file && !view && <div className="h-80 animate-pulse rounded-2xl border border-line bg-card" />}
        {error && <p className="pop text-sm text-bad">{error}</p>}
      </div>
      <aside className="panel h-fit space-y-5 p-5">
        <div>
          <p className="label mb-2">Shape</p>
          <div role="radiogroup" aria-label="Shape" className="grid grid-cols-4 gap-1.5">
            {ASPECTS.map(([id, label]) => (
              <button
                key={id}
                role="radio"
                aria-checked={aspectId === id}
                onClick={() => setAspectId(id)}
                className={`h-11 rounded-md border text-sm tabular-nums transition-colors active:scale-95 ${aspectId === id ? 'border-ink bg-ink text-paper' : 'border-line text-muted hover:border-muted hover:text-ink'}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="rounded-lg border border-line px-3 py-2.5">
          <p className="label">Result</p>
          <p className="mt-0.5 font-mono text-sm tabular-nums">{file ? `${cw} × ${ch} px` : '—'}</p>
        </div>
        <FormatSelect value={format} onChange={setFormat} allowAuto />
        {out !== 'png' && <Slider label="Quality" value={quality} min={50} max={100} onChange={setQuality} describe={qualityWord} />}
        <button className="btn btn-primary w-full py-3 text-base" disabled={!file || busy} onClick={download}>
          {busy ? 'Saving…' : file ? 'Download cropped image' : 'Add an image'}
        </button>
        {result && <p className="pop text-sm text-good">✓ Downloaded · {result}</p>}
      </aside>
    </div>
  );
}
