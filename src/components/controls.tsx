import type { OutFormat } from '../lib/files';

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
}) {
  const i = Math.max(0, options.findIndex(([v]) => v === value));
  const n = options.length;
  return (
    <div>
      <p className="label mb-2">{label}</p>
      <div className="relative grid rounded-lg border border-line p-1" style={{ gridTemplateColumns: `repeat(${n}, 1fr)` }} role="radiogroup" aria-label={label}>
        {/* Sliding pill behind the active option. */}
        <span
          aria-hidden="true"
          className="absolute inset-y-1 left-1 rounded-md bg-ink transition-transform duration-300 ease-[cubic-bezier(0.3,1.3,0.5,1)]"
          style={{ width: `calc((100% - 0.5rem) / ${n})`, transform: `translateX(${i * 100}%)` }}
        />
        {options.map(([v, text]) => (
          <button
            key={v}
            role="radio"
            aria-checked={value === v}
            onClick={() => onChange(v)}
            className={`relative rounded-md px-1 py-1.5 text-sm transition-colors duration-200 active:scale-95 ${value === v ? 'text-paper' : 'text-muted hover:text-ink'}`}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

export function FormatSelect<T extends OutFormat | 'auto'>({ value, onChange, allowAuto }: { value: T; onChange: (v: T) => void; allowAuto?: boolean }) {
  return (
    <label className="block">
      <span className="label mb-2 block">Output format</span>
      <select value={value} onChange={(e) => onChange(e.target.value as T)} className="field">
        {allowAuto && <option value="auto">Same as original</option>}
        <option value="jpeg">JPG</option>
        <option value="webp">WebP</option>
        <option value="avif">AVIF (smallest, slower)</option>
        <option value="png">PNG (lossless)</option>
      </select>
    </label>
  );
}

/** Range input with a live value; `describe` adds a plain-words reading ("Balanced"), `ends` labels the two extremes. */
export function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  suffix = '',
  describe,
  ends,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  suffix?: string;
  describe?: (v: number) => string;
  ends?: [string, string];
}) {
  const word = describe?.(value);
  return (
    <label className="block">
      <span className="label flex items-baseline justify-between gap-2">
        {label}
        <span className="flex items-baseline gap-2">
          {word && (
            <span key={word} className="pop normal-case tracking-normal text-accent">
              {word}
            </span>
          )}
          <span className="tabular-nums text-ink">
            {value}
            {suffix}
          </span>
        </span>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} className="mt-2 w-full cursor-grab accent-[var(--color-accent)] active:cursor-grabbing" />
      {ends && (
        <span className="mt-0.5 flex justify-between text-[11px] text-muted">
          <span>{ends[0]}</span>
          <span>{ends[1]}</span>
        </span>
      )}
    </label>
  );
}

/** Plain-words reading for lossy quality values. */
export const qualityWord = (q: number) => (q < 45 ? 'Tiny file' : q < 65 ? 'Small' : q < 85 ? 'Balanced' : 'Crisp');
