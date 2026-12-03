import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { Segmented, Slider } from './controls';

type Tool = 'erase' | 'restore' | 'move';

interface Props {
  /** The AI cut-out: original RGB with the model's alpha. Never mutated. */
  source: ImageData;
  /** What sits behind the subject in the final image, so the preview matches the download. */
  backdrop: { mode: 'transparent' | 'white' | 'color'; color: string };
  /** Called after each stroke (and undo/redo/reset) with the edited image. */
  onChange: (img: ImageData) => void;
}

const MAX_UNDO = 12;
const HARDNESS = 0.6; // inner fraction of the radius painted at full strength

/**
 * Brush touch-up for a cut-out. Only the alpha channel changes: the RGB of the
 * whole original is still in `source`, so "restore" brings back real pixels.
 * Each stroke paints into a coverage map and blends from the stroke's starting
 * alpha, so overlapping dabs within one stroke don't build up.
 */
export default function MaskEditor({ source, backdrop, onChange }: Props) {
  const { width: W, height: H } = source;
  const canvas = useRef<HTMLCanvasElement>(null);
  const ghost = useRef<HTMLCanvasElement>(null);
  const scroller = useRef<HTMLDivElement>(null);

  const [tool, setTool] = useState<Tool>('erase');
  const [size, setSize] = useState(40); // screen px
  const [zoom, setZoom] = useState(1);
  const [showRemoved, setShowRemoved] = useState(true);
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [, setHistoryTick] = useState(0);

  // Working buffers live in refs: they change on every pointer move.
  const display = useRef<ImageData | null>(null);
  const alpha = useRef<Uint8ClampedArray>(new Uint8ClampedArray(0));
  const undo = useRef<Uint8ClampedArray[]>([]);
  const redo = useRef<Uint8ClampedArray[]>([]);
  const stroke = useRef<{ base: Uint8ClampedArray; cov: Uint8ClampedArray; last: [number, number]; box: [number, number, number, number] } | null>(null);
  const pan = useRef<{ x: number; y: number; sl: number; st: number } | null>(null);

  const activeTool: Tool = spaceHeld ? 'move' : tool;

  // Set up buffers whenever the AI result changes.
  useEffect(() => {
    const d = new ImageData(new Uint8ClampedArray(source.data), W, H);
    display.current = d;
    const a = new Uint8ClampedArray(W * H);
    for (let i = 0; i < a.length; i++) a[i] = d.data[i * 4 + 3];
    alpha.current = a;
    undo.current = [];
    redo.current = [];
    canvas.current!.getContext('2d')!.putImageData(d, 0, 0);
    // Ghost = the full original, drawn faintly underneath to show what was removed.
    const g = new ImageData(new Uint8ClampedArray(source.data), W, H);
    for (let i = 3; i < g.data.length; i += 4) g.data[i] = 255;
    ghost.current!.getContext('2d')!.putImageData(g, 0, 0);
    setHistoryTick((t) => t + 1);
  }, [source, W, H]);

  const emit = useCallback(() => onChange(new ImageData(new Uint8ClampedArray(display.current!.data), W, H)), [onChange, W, H]);

  /** Write alpha into the display image for a region and repaint just that region. */
  const flush = (x0: number, y0: number, x1: number, y1: number) => {
    const d = display.current!.data;
    const a = alpha.current;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) d[(y * W + x) * 4 + 3] = a[y * W + x];
    canvas.current!.getContext('2d')!.putImageData(display.current!, 0, 0, x0, y0, x1 - x0, y1 - y0);
  };

  const applyAll = (next: Uint8ClampedArray) => {
    alpha.current.set(next);
    flush(0, 0, W, H);
    emit();
    setHistoryTick((t) => t + 1);
  };

  const doUndo = () => {
    const prev = undo.current.pop();
    if (!prev) return;
    redo.current.push(alpha.current.slice());
    applyAll(prev);
  };
  const doRedo = () => {
    const next = redo.current.pop();
    if (!next) return;
    undo.current.push(alpha.current.slice());
    applyAll(next);
  };
  const reset = () => {
    const orig = new Uint8ClampedArray(W * H);
    for (let i = 0; i < orig.length; i++) orig[i] = source.data[i * 4 + 3];
    undo.current.push(alpha.current.slice());
    if (undo.current.length > MAX_UNDO) undo.current.shift();
    redo.current = [];
    applyAll(orig);
  };

  /** Screen point → image pixel, plus the brush radius in image pixels. */
  const toImage = (clientX: number, clientY: number) => {
    const r = canvas.current!.getBoundingClientRect();
    const k = W / r.width;
    return { x: (clientX - r.left) * k, y: (clientY - r.top) * k, radius: (size / 2) * k };
  };

  const dab = (cx: number, cy: number, radius: number) => {
    const s = stroke.current!;
    const x0 = Math.max(0, Math.floor(cx - radius));
    const x1 = Math.min(W, Math.ceil(cx + radius + 1));
    const y0 = Math.max(0, Math.floor(cy - radius));
    const y1 = Math.min(H, Math.ceil(cy + radius + 1));
    if (x0 >= x1 || y0 >= y1) return;
    const inner = radius * HARDNESS;
    const erase = activeTool === 'erase';
    const a = alpha.current;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const dist = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
        if (dist > radius) continue;
        const f = dist <= inner ? 255 : Math.round(255 * (1 - (dist - inner) / (radius - inner)));
        const i = y * W + x;
        if (f <= s.cov[i]) continue;
        s.cov[i] = f;
        const base = s.base[i];
        a[i] = erase ? (base * (255 - f)) / 255 : base + ((255 - base) * f) / 255;
      }
    }
    s.box = [Math.min(s.box[0], x0), Math.min(s.box[1], y0), Math.max(s.box[2], x1), Math.max(s.box[3], y1)];
    flush(x0, y0, x1, y1);
  };

  const onDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    if (activeTool === 'move') {
      const sc = scroller.current!;
      pan.current = { x: e.clientX, y: e.clientY, sl: sc.scrollLeft, st: sc.scrollTop };
      return;
    }
    const p = toImage(e.clientX, e.clientY);
    stroke.current = { base: alpha.current.slice(), cov: new Uint8ClampedArray(W * H), last: [p.x, p.y], box: [W, H, 0, 0] };
    dab(p.x, p.y, p.radius);
  };

  const onMove = (e: PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    setCursor({ x: e.clientX - r.left, y: e.clientY - r.top });
    if (pan.current) {
      const sc = scroller.current!;
      sc.scrollLeft = pan.current.sl - (e.clientX - pan.current.x);
      sc.scrollTop = pan.current.st - (e.clientY - pan.current.y);
      return;
    }
    const s = stroke.current;
    if (!s) return;
    const p = toImage(e.clientX, e.clientY);
    // Fill the gap since the last event with dabs a third of a radius apart.
    const [lx, ly] = s.last;
    const steps = Math.max(1, Math.ceil(Math.hypot(p.x - lx, p.y - ly) / Math.max(1, p.radius / 3)));
    for (let i = 1; i <= steps; i++) dab(lx + ((p.x - lx) * i) / steps, ly + ((p.y - ly) * i) / steps, p.radius);
    s.last = [p.x, p.y];
  };

  const onUp = () => {
    pan.current = null;
    const s = stroke.current;
    if (!s) return;
    stroke.current = null;
    if (s.box[2] <= s.box[0]) return;
    undo.current.push(s.base);
    if (undo.current.length > MAX_UNDO) undo.current.shift();
    redo.current = [];
    setHistoryTick((t) => t + 1);
    emit();
  };

  // Keyboard: E erase, R restore, [ ] size, Ctrl+Z / Ctrl+Shift+Z, hold Space to pan.
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, textarea, select, [contenteditable]')) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        e.shiftKey ? doRedo() : doUndo();
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        doRedo();
      } else if (mod) {
        return;
      } else if (e.key === 'e' || e.key === 'E') setTool('erase');
      else if (e.key === 'r' || e.key === 'R') setTool('restore');
      else if (e.key === '[') setSize((s) => Math.max(4, Math.round(s / 1.25)));
      else if (e.key === ']') setSize((s) => Math.min(200, Math.round(s * 1.25)));
      else if (e.key === ' ' && !e.repeat) {
        e.preventDefault();
        setSpaceHeld(true);
      }
    };
    const up = (e: KeyboardEvent) => e.key === ' ' && setSpaceHeld(false);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  });

  const behind =
    backdrop.mode === 'transparent'
      ? { backgroundImage: 'conic-gradient(#0001 25%, transparent 0 50%, #0001 0 75%, transparent 0)', backgroundSize: '20px 20px', backgroundColor: '#fff' }
      : { background: backdrop.mode === 'white' ? '#fff' : backdrop.color };

  return (
    <div className="panel overflow-hidden">
      {/* Toolbar */}
      <div className="flex flex-wrap items-end gap-x-5 gap-y-3 border-b border-line p-3">
        <div className="w-56">
          <Segmented
            label="Brush"
            value={tool}
            options={[
              ['erase', 'Erase'],
              ['restore', 'Restore'],
              ['move', 'Move'],
            ]}
            onChange={setTool}
          />
        </div>
        <div className="w-40">
          <Slider label="Size" value={size} min={4} max={200} onChange={setSize} suffix="px" />
        </div>
        <div>
          <p className="label mb-2">Zoom</p>
          <div className="flex gap-1">
            {[1, 2, 4].map((z) => (
              <button key={z} onClick={() => setZoom(z)} className={`btn px-2.5 py-1 font-mono text-xs ${zoom === z ? 'border-ink bg-ink text-paper' : ''}`}>
                {z === 1 ? 'Fit' : `${z}×`}
              </button>
            ))}
          </div>
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          <button className="btn px-2.5 py-1 text-xs" onClick={doUndo} disabled={!undo.current.length} title="Undo (Ctrl+Z)">
            ↶ Undo
          </button>
          <button className="btn px-2.5 py-1 text-xs" onClick={doRedo} disabled={!redo.current.length} title="Redo (Ctrl+Shift+Z)">
            ↷ Redo
          </button>
          <button className="btn px-2.5 py-1 text-xs" onClick={reset} disabled={!undo.current.length} title="Back to the AI result">
            Reset
          </button>
        </div>
      </div>

      {/* Canvas */}
      <div ref={scroller} className="max-h-[70vh] overflow-auto bg-paper">
        <div className="relative mx-auto" style={{ width: `${zoom * 100}%`, maxWidth: zoom === 1 ? `min(100%, calc(70vh * ${W / H}))` : undefined, ...behind }}>
          <canvas ref={ghost} width={W} height={H} aria-hidden="true" className="absolute inset-0 h-full w-full transition-opacity" style={{ opacity: showRemoved ? 0.3 : 0, filter: 'grayscale(1)' }} />
          <canvas
            ref={canvas}
            width={W}
            height={H}
            aria-label="Cut-out. Paint to erase or restore."
            className="relative block h-auto w-full touch-none select-none"
            style={{ cursor: activeTool === 'move' ? (pan.current ? 'grabbing' : 'grab') : 'none' }}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            onPointerLeave={() => setCursor(null)}
          />
          {cursor && activeTool !== 'move' && (
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute rounded-full border-2 ${activeTool === 'erase' ? 'border-bad' : 'border-good'}`}
              style={{ left: cursor.x - size / 2, top: cursor.y - size / 2, width: size, height: size, boxShadow: '0 0 0 1px rgb(255 255 255 / 0.8)' }}
            />
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line px-3 py-2 text-xs text-muted">
        <label className="flex cursor-pointer items-center gap-2">
          <input type="checkbox" checked={showRemoved} onChange={(e) => setShowRemoved(e.target.checked)} className="accent-[var(--color-accent)]" />
          Show removed parts (grey)
        </label>
        <span className="ml-auto hidden pointer-fine:inline">
          <kbd className="font-mono">E</kbd> erase · <kbd className="font-mono">R</kbd> restore · <kbd className="font-mono">[ ]</kbd> size · hold <kbd className="font-mono">Space</kbd> to move ·{' '}
          <kbd className="font-mono">Ctrl Z</kbd> undo
        </span>
      </div>
    </div>
  );
}
