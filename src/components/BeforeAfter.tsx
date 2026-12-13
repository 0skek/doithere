import { useRef, useState, type ReactNode } from 'react';

/** Drag (or arrow-key) comparison slider. `after` may be transparent - shown over a checkerboard. */
export default function BeforeAfter({
  before,
  after,
  checker = false,
  beforeLabel = 'Before',
  afterLabel = 'After',
}: {
  before: string;
  after: string;
  checker?: boolean;
  beforeLabel?: ReactNode;
  afterLabel?: ReactNode;
}) {
  const [pos, setPos] = useState(50);
  // Wiggle the handle until the first touch, so it's obvious it can be dragged.
  const [touched, setTouched] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  const move = (clientX: number) => {
    const r = box.current!.getBoundingClientRect();
    setPos(Math.min(100, Math.max(0, ((clientX - r.left) / r.width) * 100)));
  };

  const bg = checker
    ? { backgroundImage: 'conic-gradient(#0001 25%, transparent 0 50%, #0001 0 75%, transparent 0)', backgroundSize: '20px 20px' }
    : undefined;

  return (
    <div
      ref={box}
      className="relative cursor-ew-resize touch-pan-y select-none overflow-hidden rounded-xl border border-line"
      style={bg}
      onPointerDown={(e) => {
        (e.target as Element).setPointerCapture(e.pointerId);
        setTouched(true);
        move(e.clientX);
      }}
      onPointerMove={(e) => e.buttons && move(e.clientX)}
    >
      <img src={after} alt="Result" className="block max-h-[70vh] w-full object-contain" draggable={false} />
      <div className="absolute inset-0" style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}>
        <img src={before} alt="Original" className="block h-full w-full object-contain" draggable={false} style={{ background: 'var(--color-card)' }} />
      </div>
      <div className="pointer-events-none absolute inset-y-0 w-px bg-ink/80" style={{ left: `${pos}%` }} />
      <div
        role="slider"
        tabIndex={0}
        aria-label="Compare before and after"
        aria-valuenow={Math.round(pos)}
        aria-valuemin={0}
        aria-valuemax={100}
        onKeyDown={(e) => {
          setTouched(true);
          if (e.key === 'ArrowLeft') setPos((p) => Math.max(0, p - 5));
          if (e.key === 'ArrowRight') setPos((p) => Math.min(100, p + 5));
        }}
        className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2"
        style={{ left: `${pos}%` }}
      >
        <div
          className={`grid h-10 w-10 place-items-center rounded-full border border-line bg-card font-mono text-xs shadow-md transition-transform hover:scale-110 ${touched ? '' : 'nudge'}`}
        >
          ⇆
        </div>
      </div>
      <span className="label absolute left-3 top-3 rounded bg-card/90 px-1.5 py-0.5 transition-opacity" style={{ opacity: pos < 12 ? 0.25 : 1 }}>
        {beforeLabel}
      </span>
      <span className="label absolute right-3 top-3 rounded bg-card/90 px-1.5 py-0.5 transition-opacity" style={{ opacity: pos > 88 ? 0.25 : 1 }}>
        {afterLabel}
      </span>
    </div>
  );
}
