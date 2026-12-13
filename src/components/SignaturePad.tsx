import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { Segmented } from './controls';
import { decodeToBitmap } from '../lib/decode';

export interface Ink {
  id: string;
  /** Transparent PNG, trimmed to the ink. */
  blob: Blob;
  url: string;
  /** height / width */
  aspect: number;
  label: string;
}

let seq = 0;

/** Crop a canvas to its non-transparent pixels, with a little padding. */
async function trimToInk(c: HTMLCanvasElement, label: string): Promise<Ink | null> {
  const g = c.getContext('2d', { willReadFrequently: true })!;
  const { data, width, height } = g.getImageData(0, 0, c.width, c.height);
  let x0 = width,
    y0 = height,
    x1 = -1,
    y1 = -1;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (data[(y * width + x) * 4 + 3] > 16) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  if (x1 < 0) return null;
  const pad = Math.round(Math.max(x1 - x0, y1 - y0) * 0.03) + 2;
  x0 = Math.max(0, x0 - pad);
  y0 = Math.max(0, y0 - pad);
  x1 = Math.min(width - 1, x1 + pad);
  y1 = Math.min(height - 1, y1 + pad);
  const out = document.createElement('canvas');
  out.width = x1 - x0 + 1;
  out.height = y1 - y0 + 1;
  out.getContext('2d')!.drawImage(c, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  const blob = await new Promise<Blob>((res, rej) => out.toBlob((b) => (b ? res(b) : rej(new Error('Could not save the signature.'))), 'image/png'));
  return { id: `ink${++seq}`, blob, url: URL.createObjectURL(blob), aspect: out.height / out.width, label };
}

/** Render one line of text as a trimmed transparent image (dates, names, initials). */
export async function textInk(text: string, font: string, color: string, label = text): Promise<Ink | null> {
  await document.fonts.load(font).catch(() => {});
  const c = document.createElement('canvas');
  const g = c.getContext('2d')!;
  g.font = font;
  c.width = Math.ceil(g.measureText(text).width + 80);
  c.height = 260;
  g.font = font;
  g.fillStyle = color;
  g.textBaseline = 'middle';
  g.fillText(text, 40, 130);
  return trimToInk(c, label);
}

const COLORS: [string, string][] = [
  ['#111111', 'Black'],
  ['#1a3a9e', 'Blue'],
];
const SCRIPT = '"Segoe Script", "Snell Roundhand", "Brush Script MT", "URW Chancery L", "Z003", cursive';

type Mode = 'draw' | 'type' | 'upload';

/** Draw, type or upload a signature; hands back a trimmed transparent PNG. */
export default function SignaturePad({ onInk }: { onInk: (ink: Ink) => void }) {
  const [mode, setMode] = useState<Mode>('draw');
  const [color, setColor] = useState(COLORS[0][0]);
  const [name, setName] = useState('');
  const [style, setStyle] = useState<'script' | 'plain'>('script');
  const [empty, setEmpty] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const last = useRef<{ x: number; y: number; mx: number; my: number } | null>(null);

  // Size the drawing canvas for the screen's pixel density.
  useEffect(() => {
    const c = canvas.current;
    if (!c || mode !== 'draw') return;
    const k = Math.max(2, devicePixelRatio || 1);
    c.width = c.clientWidth * k;
    c.height = c.clientHeight * k;
    setEmpty(true);
  }, [mode]);

  const point = (e: RPointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    const k = canvas.current!.width / r.width;
    return { x: (e.clientX - r.left) * k, y: (e.clientY - r.top) * k };
  };
  const down = (e: RPointerEvent) => {
    e.preventDefault();
    canvas.current!.setPointerCapture(e.pointerId);
    const p = point(e);
    last.current = { ...p, mx: p.x, my: p.y };
    const g = canvas.current!.getContext('2d')!;
    g.fillStyle = color;
    g.beginPath();
    g.arc(p.x, p.y, canvas.current!.width / 260, 0, Math.PI * 2);
    g.fill();
    setEmpty(false);
  };
  const move = (e: RPointerEvent) => {
    const l = last.current;
    if (!l) return;
    const p = point(e);
    const g = canvas.current!.getContext('2d')!;
    // Smooth with midpoints: a quadratic curve through each sample.
    const mx = (l.x + p.x) / 2;
    const my = (l.y + p.y) / 2;
    g.strokeStyle = color;
    g.lineWidth = canvas.current!.width / 130;
    g.lineCap = g.lineJoin = 'round';
    g.beginPath();
    g.moveTo(l.mx, l.my);
    g.quadraticCurveTo(l.x, l.y, mx, my);
    g.stroke();
    last.current = { ...p, mx, my };
  };
  const up = () => (last.current = null);

  const clear = () => {
    const c = canvas.current!;
    c.getContext('2d')!.clearRect(0, 0, c.width, c.height);
    setEmpty(true);
  };

  const useDrawn = async () => {
    const ink = await trimToInk(canvas.current!, 'Signature');
    if (ink) {
      onInk(ink);
      clear();
    }
  };

  const useTyped = async () => {
    const font = style === 'script' ? `italic 400 150px ${SCRIPT}` : '600 130px "Bricolage Grotesque Variable", system-ui, sans-serif';
    const ink = await textInk(name.trim(), font, color, name.trim());
    if (ink) onInk(ink);
  };

  /** Photo of a signature on paper: paper becomes transparent, ink keeps its colour. */
  const upload = async (file: File) => {
    setError(null);
    try {
      const bmp = await decodeToBitmap(file);
      const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * k);
      c.height = Math.round(bmp.height * k);
      const g = c.getContext('2d', { willReadFrequently: true })!;
      g.drawImage(bmp, 0, 0, c.width, c.height);
      bmp.close();
      const img = g.getImageData(0, 0, c.width, c.height);
      const d = img.data;
      // Paper brightness = a high percentile of luminance, so grey phone photos work too.
      const hist = new Uint32Array(256);
      for (let i = 0; i < d.length; i += 4) hist[Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2])]++;
      let acc = 0,
        paper = 255;
      for (let v = 255; v >= 0; v--) if ((acc += hist[v]) > (d.length / 4) * 0.4) {
        paper = v;
        break;
      }
      for (let i = 0; i < d.length; i += 4) {
        const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        const ink = Math.min(1, Math.max(0, (paper - 18 - y) / 70));
        d[i + 3] = Math.round(d[i + 3] * ink);
      }
      g.putImageData(img, 0, 0);
      const ink = await trimToInk(c, 'Signature');
      if (ink) onInk(ink);
      else setError('No ink found. Use a clear photo of the signature on plain paper.');
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="space-y-3">
      <Segmented
        label="Your signature"
        value={mode}
        onChange={setMode}
        options={[
          ['draw', 'Draw'],
          ['type', 'Type'],
          ['upload', 'Photo'],
        ]}
      />
      {mode === 'draw' && (
        <div className="fade-in">
          <div className="relative">
            <canvas
              ref={canvas}
              aria-label="Signature pad: draw with a mouse, finger or pen"
              className="block aspect-[5/2] w-full touch-none cursor-crosshair rounded-lg border border-line bg-white"
              onPointerDown={down}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={up}
            />
            <span aria-hidden="true" className="pointer-events-none absolute inset-x-5 bottom-[28%] border-b border-dashed border-[#c9c5b8]" />
            {empty && <span className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-[#8a8678]">Sign here</span>}
          </div>
          <div className="mt-2 flex gap-2">
            <button className="btn h-10 flex-1" disabled={empty} onClick={clear}>
              Clear
            </button>
            <button className="btn btn-primary h-10 flex-[2]" disabled={empty} onClick={useDrawn}>
              Use signature
            </button>
          </div>
        </div>
      )}
      {mode === 'type' && (
        <div className="fade-in space-y-2">
          <input className="field text-base" placeholder="Your name" value={name} onChange={(e) => setName(e.target.value)} aria-label="Name to sign with" maxLength={60} />
          <div className="grid grid-cols-2 gap-2">
            {(['script', 'plain'] as const).map((s) => (
              <button
                key={s}
                aria-pressed={style === s}
                onClick={() => setStyle(s)}
                className={`h-14 truncate rounded-md border bg-white px-2 text-[#111] transition-colors ${style === s ? 'border-ink' : 'border-line hover:border-muted'}`}
                style={{ font: s === 'script' ? `italic 400 22px ${SCRIPT}` : '600 19px "Bricolage Grotesque Variable", system-ui', color }}
              >
                {name.trim() || 'Your name'}
              </button>
            ))}
          </div>
          <button className="btn btn-primary h-10 w-full" disabled={!name.trim()} onClick={useTyped}>
            Use signature
          </button>
        </div>
      )}
      {mode === 'upload' && (
        <div className="fade-in space-y-2">
          <label className="flex h-28 cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-line text-center text-sm text-muted hover:border-muted hover:text-ink">
            <input type="file" accept="image/*" className="sr-only" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
            <span className="font-medium text-ink">Choose a photo of your signature</span>
            <span className="mt-1 text-xs">Sign on white paper; the paper is removed.</span>
          </label>
          {error && <p className="text-xs text-bad">{error}</p>}
        </div>
      )}
      {mode !== 'upload' && (
        <div role="radiogroup" aria-label="Ink colour" className="flex items-center gap-3 text-xs text-muted">
          Ink
          {COLORS.map(([c, n]) => (
            <button
              key={c}
              role="radio"
              aria-checked={color === c}
              aria-label={n}
              onClick={() => setColor(c)}
              className={`grid h-8 w-8 place-items-center rounded-full border-2 ${color === c ? 'border-ink' : 'border-transparent'}`}
            >
              <span className="h-5 w-5 rounded-full" style={{ background: c }} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
