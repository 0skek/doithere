import { useState } from 'react';
import DropZone from '../DropZone';
import { Segmented, Slider } from '../controls';
import { StampPreview, usePdfStamp, type StampCtx } from '../PdfStamp';
import type { ToolProps } from '../ToolApp';
import { stampText, visualSize } from '../../lib/pdfStamp';

type Pos = 'tl' | 'tc' | 'tr' | 'bl' | 'bc' | 'br';
type Fmt = 'n' | 'page' | 'of' | 'slash';
type Margin = 'tight' | 'normal' | 'wide';

interface Settings {
  pos: Pos;
  fmt: Fmt;
  /** 1-based page that gets the first number; earlier pages (cover, contents) stay blank. */
  from: number;
  /** The number printed on that page. */
  start: number;
  size: number;
  margin: Margin;
}

const MARGIN: Record<Margin, number> = { tight: 18, normal: 30, wide: 48 };
const POSITIONS: [Pos, string][] = [
  ['tl', 'Top left'],
  ['tc', 'Top centre'],
  ['tr', 'Top right'],
  ['bl', 'Bottom left'],
  ['bc', 'Bottom centre'],
  ['br', 'Bottom right'],
];
const H_ALIGN = { l: 0, c: 0.5, r: 1 } as const;

export function pageLabel(fmt: Fmt, n: number, total: number) {
  if (fmt === 'page') return `Page ${n}`;
  if (fmt === 'of') return `Page ${n} of ${total}`;
  if (fmt === 'slash') return `${n} / ${total}`;
  return `${n}`;
}

function stamp({ lib, page, fonts, index, count }: StampCtx, s: Settings) {
  const from = Math.min(s.from, count);
  if (index < from - 1) return;
  const n = s.start + index - (from - 1);
  const total = s.start + count - from;
  const { w, h } = visualSize(page);
  const m = MARGIN[s.margin];
  const ax = H_ALIGN[s.pos[1] as keyof typeof H_ALIGN];
  stampText(lib, page, {
    text: pageLabel(s.fmt, n, total),
    font: fonts.regular,
    size: s.size,
    color: lib.rgb(0.1, 0.1, 0.1),
    u: m + ax * (w - 2 * m),
    v: s.pos[0] === 'b' ? m : h - m - s.size * 0.718,
    ax,
  });
}

/** A tiny page with a dot where the number goes. */
function PositionPicker({ value, onChange }: { value: Pos; onChange: (p: Pos) => void }) {
  return (
    <div>
      <p className="label mb-2">Position</p>
      <div role="radiogroup" aria-label="Position" className="grid grid-cols-3 gap-2">
        {POSITIONS.map(([p, name]) => {
          const on = value === p;
          return (
            <button
              key={p}
              role="radio"
              aria-checked={on}
              aria-label={name}
              title={name}
              onClick={() => onChange(p)}
              className={`relative h-12 rounded-md border transition-colors duration-150 active:scale-95 ${on ? 'border-ink bg-card' : 'border-line hover:border-muted'}`}
            >
              <span
                aria-hidden="true"
                className={`absolute h-1.5 w-3 rounded-full transition-colors ${on ? 'bg-accent' : 'bg-muted/60'}`}
                style={{
                  [p[0] === 't' ? 'top' : 'bottom']: 7,
                  left: p[1] === 'l' ? 10 : p[1] === 'c' ? 'calc(50% - 6px)' : 'calc(100% - 22px)',
                }}
              />
            </button>
          );
        })}
      </div>
    </div>
  );
}

function NumberField({ label, value, min, max, onChange, hint }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void; hint?: string }) {
  return (
    <label className="block">
      <span className="label mb-2 block">{label}</span>
      <input
        type="number"
        inputMode="numeric"
        className="field text-base tabular-nums"
        min={min}
        max={max}
        value={value}
        onChange={(e) => {
          const v = Math.round(+e.target.value);
          if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v)));
        }}
      />
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

export default function PdfPageNumbersTool({ tool, initialFiles }: ToolProps) {
  const [s, setS] = useState<Settings>({ pos: 'bc', fmt: 'n', from: 1, start: 1, size: 11, margin: 'normal' });
  const set = <K extends keyof Settings>(k: K) => (v: Settings[K]) => setS((o) => ({ ...o, [k]: v }));
  const st = usePdfStamp({ initialFiles, settings: s, stamp, firstStamped: (count, x) => Math.min(x.from, count) - 1, suffix: 'numbered' });
  const from = Math.min(s.from, st.count || s.from);
  const total = s.start + Math.max(0, st.count - from);

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="space-y-4">
        <DropZone accept={tool.accepts} multiple={false} onFiles={st.load} compact={!!st.file} />
        {st.file && (
          <StampPreview
            file={st.file}
            count={st.count}
            index={st.index}
            setIndex={st.setIndex}
            preview={st.preview}
            error={st.error}
            focus={{ x: H_ALIGN[s.pos[1] as keyof typeof H_ALIGN], y: s.pos[0] === 't' ? 0 : 1 }}
          />
        )}
        {st.error && <p className="pop text-sm text-bad">{st.error}</p>}
      </div>
      <aside className="panel h-fit space-y-5 p-5">
        <PositionPicker value={s.pos} onChange={set('pos')} />
        <label className="block">
          <span className="label mb-2 block">Style</span>
          <select className="field" value={s.fmt} onChange={(e) => set('fmt')(e.target.value as Fmt)}>
            {(['n', 'page', 'of', 'slash'] as Fmt[]).map((f) => (
              <option key={f} value={f}>
                {pageLabel(f, s.start, st.count ? total : 12)}
              </option>
            ))}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-3">
          <NumberField label="Start on page" value={s.from} min={1} max={Math.max(1, st.count || 9999)} onChange={set('from')} />
          <NumberField label="With number" value={s.start} min={0} max={99999} onChange={set('start')} />
        </div>
        <p className="-mt-2 text-xs text-muted">
          {s.from > 1 ? `Pages before ${s.from} (a cover, contents) stay unnumbered.` : 'To skip a cover page, start on page 2.'}
        </p>
        <Slider label="Text size" value={s.size} min={7} max={20} suffix=" pt" onChange={set('size')} />
        <Segmented
          label="Distance from edge"
          value={s.margin}
          onChange={set('margin')}
          options={[
            ['tight', 'Tight'],
            ['normal', 'Normal'],
            ['wide', 'Wide'],
          ]}
        />
        <button className="btn btn-primary w-full py-3 text-base" disabled={!st.count || !!st.busy} onClick={() => st.download(false)}>
          {st.busy ?? (st.count ? 'Download numbered PDF' : 'Add a PDF')}
        </button>
        {st.result && <p className="pop text-sm text-good">✓ Downloaded · {st.result}</p>}
      </aside>
    </div>
  );
}
