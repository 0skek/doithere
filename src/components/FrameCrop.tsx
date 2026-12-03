import { useEffect, useRef, type PointerEvent as RPointerEvent } from 'react';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Largest rect of this aspect that fits the image. */
export function maxRect(imgW: number, imgH: number, aspect: number) {
  const w = Math.min(imgW, imgH * aspect);
  return { w, h: w / aspect };
}

export function clampRect(r: Rect, imgW: number, imgH: number, aspect: number): Rect {
  const m = maxRect(imgW, imgH, aspect);
  const w = Math.max(m.w * 0.08, Math.min(m.w, r.w));
  const h = w / aspect;
  return { w, h, x: Math.max(0, Math.min(imgW - w, r.x)), y: Math.max(0, Math.min(imgH - h, r.y)) };
}

/** Starting frame: as big as fits; portraits sit high so the head isn't cut. */
export function initialRect(imgW: number, imgH: number, aspect: number, portrait: boolean): Rect {
  const m = maxRect(imgW, imgH, aspect);
  const w = portrait ? m.w * 0.92 : m.w;
  const h = w / aspect;
  return clampRect({ w, h, x: (imgW - w) / 2, y: portrait ? (imgH - h) * 0.25 : (imgH - h) / 2 }, imgW, imgH, aspect);
}

/**
 * Fixed-aspect crop frame over the whole picture. Drag the frame to move it,
 * the corner (or wheel / slider / +−) to resize. Coordinates are source pixels.
 */
export default function FrameCrop({
  src,
  imgW,
  imgH,
  aspect,
  rect,
  onChange,
  faceGuide,
}: {
  src: string;
  imgW: number;
  imgH: number;
  aspect: number;
  rect: Rect;
  onChange: (r: Rect) => void;
  faceGuide?: boolean;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<{ mode: 'move' | 'size'; sx: number; sy: number; start: Rect } | null>(null);
  const m = maxRect(imgW, imgH, aspect);
  const set = (r: Rect) => onChange(clampRect(r, imgW, imgH, aspect));

  const scale = () => imgW / (stage.current?.clientWidth || imgW);

  const down = (mode: 'move' | 'size') => (e: RPointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    drag.current = { mode, sx: e.clientX, sy: e.clientY, start: rect };
  };
  const move = (e: RPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const k = scale();
    const dx = (e.clientX - d.sx) * k;
    const dy = (e.clientY - d.sy) * k;
    if (d.mode === 'move') set({ ...d.start, x: d.start.x + dx, y: d.start.y + dy });
    else {
      // Resize from the bottom-right corner, top-left stays put.
      const w = Math.max(d.start.w + dx, (d.start.h + dy) * aspect);
      set({ ...d.start, w, h: w / aspect });
    }
  };
  const up = () => (drag.current = null);

  const zoomTo = (w: number) => {
    const cx = rect.x + rect.w / 2;
    const cy = rect.y + rect.h / 2;
    const c = clampRect({ x: 0, y: 0, w, h: w / aspect }, imgW, imgH, aspect);
    set({ ...c, x: cx - c.w / 2, y: cy - c.h / 2 });
  };

  // Wheel zoom needs a non-passive listener to stop the page scrolling.
  const zoomRef = useRef(zoomTo);
  zoomRef.current = zoomTo;
  const rectRef = useRef(rect);
  rectRef.current = rect;
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomRef.current(rectRef.current.w * (e.deltaY > 0 ? 1.06 : 1 / 1.06));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const pct = (v: number, of: number) => `${(v / of) * 100}%`;
  const zoom = Math.round((m.w / rect.w) * 100);

  const nudge = (e: React.KeyboardEvent) => {
    const step = (e.shiftKey ? 20 : 4) * scale();
    const map: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (map[e.key]) {
      e.preventDefault();
      set({ ...rect, x: rect.x + map[e.key][0], y: rect.y + map[e.key][1] });
    } else if (e.key === '+' || e.key === '=') zoomTo(rect.w / 1.1);
    else if (e.key === '-') zoomTo(rect.w * 1.1);
  };

  return (
    <div>
      <div className="grid place-items-center rounded-xl bg-[repeating-conic-gradient(var(--color-line)_0_25%,transparent_0_50%)] bg-[length:16px_16px] p-2">
        <div ref={stage} className="relative touch-none select-none overflow-hidden" style={{ maxWidth: '100%', width: `min(100%, calc(58vh * ${imgW / imgH}))` }} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
          <img src={src} alt="" draggable={false} className="block w-full" />
          <div
            role="slider"
            tabIndex={0}
            aria-label="Crop frame. Arrow keys move it, plus and minus zoom."
            aria-valuenow={zoom}
            onKeyDown={nudge}
            onPointerDown={down('move')}
            className="absolute cursor-move outline-none ring-accent focus-visible:ring-2"
            style={{
              left: pct(rect.x, imgW),
              top: pct(rect.y, imgH),
              width: pct(rect.w, imgW),
              height: pct(rect.h, imgH),
              boxShadow: '0 0 0 9999px rgb(10 10 8 / 0.55)',
              outline: '1.5px solid #fff',
            }}
          >
            {/* Rule of thirds */}
            <span className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,transparent_33.2%,rgb(255_255_255/0.35)_33.3%,transparent_33.5%,transparent_66.5%,rgb(255_255_255/0.35)_66.6%,transparent_66.8%),linear-gradient(to_bottom,transparent_33.2%,rgb(255_255_255/0.35)_33.3%,transparent_33.5%,transparent_66.5%,rgb(255_255_255/0.35)_66.6%,transparent_66.8%)]" />
            {faceGuide && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute rounded-[50%] border-2 border-dashed border-white/70"
                style={{ left: '22%', right: '22%', top: '12%', bottom: '28%' }}
              />
            )}
            <span
              onPointerDown={down('size')}
              aria-hidden="true"
              className="absolute -right-3 -bottom-3 h-7 w-7 cursor-nwse-resize rounded-full border-2 border-white bg-accent shadow"
            />
          </div>
        </div>
      </div>
      <div className="mt-3 flex items-center gap-3">
        <button type="button" className="btn h-8 w-8 p-0" aria-label="Zoom out" onClick={() => zoomTo(rect.w * 1.15)}>
          −
        </button>
        <input
          type="range"
          aria-label="Zoom"
          min={100}
          max={1000}
          value={zoom}
          onChange={(e) => zoomTo(m.w / (+e.target.value / 100))}
          className="flex-1 accent-[var(--color-accent)]"
        />
        <button type="button" className="btn h-8 w-8 p-0" aria-label="Zoom in" onClick={() => zoomTo(rect.w / 1.15)}>
          +
        </button>
      </div>
      {faceGuide && <p className="mt-1 text-xs text-muted">Fit your face inside the dashed oval: head near the top, shoulders at the bottom.</p>}
    </div>
  );
}
