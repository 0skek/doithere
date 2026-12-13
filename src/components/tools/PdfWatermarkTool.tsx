import { useMemo, useState } from 'react';
import DropZone from '../DropZone';
import { Segmented, Slider } from '../controls';
import { StampPreview, usePdfStamp, type StampCtx } from '../PdfStamp';
import type { ToolProps } from '../ToolApp';
import { hasUnprintable } from '../../lib/pdf';
import { parseRanges } from '../../lib/pdfRender';
import { stampText, visualSize } from '../../lib/pdfStamp';

type Layout = 'diagonal' | 'across' | 'tile';
type Colour = 'grey' | 'red' | 'blue';

interface Settings {
  text: string;
  layout: Layout;
  /** How much of the page the text spans, 20-100. */
  size: number;
  /** Percent. */
  opacity: number;
  colour: Colour;
  /** Page list like "1-3, 5"; empty means every page. */
  pages: string;
}

const COLOUR: Record<Colour, [number, number, number]> = {
  grey: [0.42, 0.42, 0.42],
  red: [0.78, 0.16, 0.1],
  blue: [0.13, 0.3, 0.85],
};

const SWATCH: Record<Colour, string> = { grey: '#6b6b6b', red: '#c7291a', blue: '#214dd9' };

const today = () => new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
const PRESETS = ['CONFIDENTIAL', 'DRAFT', 'COPY', 'SAMPLE', 'For KYC only'];

function pageSet(spec: string, count: number): Set<number> | null | 'error' {
  if (!spec.trim()) return null;
  const r = parseRanges(spec, count);
  return 'error' in r ? 'error' : new Set(r.groups.flat().map((n) => n - 1));
}

function stamp({ lib, page, fonts, index, count }: StampCtx, s: Settings) {
  const text = s.text.trim();
  if (!text) return;
  const only = pageSet(s.pages, count);
  if (only === 'error' || (only && !only.has(index))) return;

  const font = fonts.bold;
  const { w, h } = visualSize(page);
  const at1 = font.widthOfTextAtSize(text, 1) || 1;
  const common = { text, font, color: lib.rgb(...COLOUR[s.colour]), opacity: s.opacity / 100, ax: 0.5, ay: 0.5 };
  const k = s.size / 100;

  if (s.layout === 'tile') {
    const angle = 30;
    const size = Math.min((w * k * 0.38) / at1, Math.min(w, h) * 0.09);
    const tw = at1 * size;
    const a = (angle * Math.PI) / 180;
    const stepU = tw * Math.cos(a) + size * 3;
    const stepV = tw * Math.sin(a) + size * 3.2;
    let drawn = 0;
    for (let row = 0, v = stepV / 2; v < h + stepV && drawn < 240; row++, v += stepV) {
      for (let u = row % 2 ? stepU / 2 : 0; u < w + stepU && drawn < 240; u += stepU, drawn++) {
        stampText(lib, page, { ...common, size, u, v, angle });
      }
    }
    return;
  }

  const diagonal = s.layout === 'diagonal';
  const angle = diagonal ? (Math.atan2(h, w) * 180) / Math.PI : 0;
  const span = diagonal ? Math.hypot(w, h) * 0.78 : w * 0.88;
  const size = Math.min((span * k) / at1, Math.min(w, h) * 0.3);
  stampText(lib, page, { ...common, size, u: w / 2, v: h / 2, angle });
}

export default function PdfWatermarkTool({ tool, initialFiles }: ToolProps) {
  const [s, setS] = useState<Settings>({ text: 'CONFIDENTIAL', layout: 'diagonal', size: 70, opacity: 22, colour: 'grey', pages: '' });
  const [flatten, setFlatten] = useState(false);
  const set = <K extends keyof Settings>(k: K) => (v: Settings[K]) => setS((o) => ({ ...o, [k]: v }));
  const st = usePdfStamp({
    initialFiles,
    settings: s,
    stamp,
    firstStamped: (count, x) => {
      const only = pageSet(x.pages, count);
      return only && only !== 'error' && only.size ? Math.min(...only) : 0;
    },
    suffix: 'watermarked',
  });

  const pagesError = useMemo(() => {
    if (!st.count || !s.pages.trim()) return null;
    const r = parseRanges(s.pages, st.count);
    return 'error' in r ? r.error : null;
  }, [s.pages, st.count]);
  const odd = hasUnprintable(s.text);
  const ready = st.count > 0 && !!s.text.trim() && !pagesError;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="space-y-4">
        <DropZone accept={tool.accepts} multiple={false} onFiles={st.load} compact={!!st.file} />
        {st.file && <StampPreview file={st.file} count={st.count} index={st.index} setIndex={st.setIndex} preview={st.preview} error={st.error} />}
        {st.error && <p className="pop text-sm text-bad">{st.error}</p>}
      </div>
      <aside className="panel h-fit space-y-5 p-5">
        <label className="block">
          <span className="label mb-2 block">Watermark text</span>
          <input className="field text-base" value={s.text} maxLength={80} onChange={(e) => set('text')(e.target.value)} placeholder="CONFIDENTIAL" />
          {odd && <span className="mt-1 block text-xs text-warn">Only Latin letters can be printed here; other characters show as “?”.</span>}
        </label>
        <div className="-mt-2 flex flex-wrap gap-1.5">
          {[...PRESETS, `Copy · ${today()}`].map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => set('text')(p)}
              className={`rounded-full border px-2.5 py-1.5 text-xs transition-colors active:scale-95 ${s.text === p ? 'border-ink text-ink' : 'border-line text-muted hover:border-muted hover:text-ink'}`}
            >
              {p}
            </button>
          ))}
        </div>
        <Segmented
          label="Layout"
          value={s.layout}
          onChange={set('layout')}
          options={[
            ['diagonal', 'Diagonal'],
            ['across', 'Across'],
            ['tile', 'Repeat'],
          ]}
        />
        <Slider label="Size" value={s.size} min={20} max={100} suffix="%" onChange={set('size')} />
        <Slider label="Opacity" value={s.opacity} min={5} max={70} suffix="%" onChange={set('opacity')} ends={['Faint', 'Strong']} />
        <div>
          <p className="label mb-2">Colour</p>
          <div role="radiogroup" aria-label="Colour" className="flex gap-2">
            {(Object.keys(COLOUR) as Colour[]).map((c) => (
              <button
                key={c}
                role="radio"
                aria-checked={s.colour === c}
                onClick={() => set('colour')(c)}
                className={`flex h-11 flex-1 items-center justify-center gap-2 rounded-md border text-sm capitalize transition-colors active:scale-95 ${s.colour === c ? 'border-ink' : 'border-line text-muted hover:border-muted'}`}
              >
                <span aria-hidden="true" className="h-3.5 w-3.5 rounded-full" style={{ background: SWATCH[c] }} />
                {c}
              </button>
            ))}
          </div>
        </div>
        <label className="block">
          <span className="label mb-2 block">Pages</span>
          <input className="field font-mono" value={s.pages} onChange={(e) => set('pages')(e.target.value)} placeholder="All pages" aria-label="Pages to watermark" aria-invalid={!!pagesError} />
          {pagesError ? <span className="mt-1 block text-xs text-bad">{pagesError}</span> : <span className="mt-1 block text-xs text-muted">Leave empty for every page, or type like 1-3, 5.</span>}
        </label>
        <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-line p-3 hover:border-muted">
          <input type="checkbox" className="mt-1 h-4 w-4 accent-[var(--color-accent)]" checked={flatten} onChange={(e) => setFlatten(e.target.checked)} />
          <span className="text-sm">
            <span className="font-medium">Burn into the pages</span>
            <span className="mt-0.5 block text-xs text-muted">Makes the watermark impossible to delete in a PDF editor. Pages become images, so text is no longer selectable.</span>
          </span>
        </label>
        <button className="btn btn-primary w-full py-3 text-base" disabled={!ready || !!st.busy} onClick={() => st.download(flatten)}>
          {st.busy ?? (!st.count ? 'Add a PDF' : !s.text.trim() ? 'Type the watermark text' : 'Download watermarked PDF')}
        </button>
        {st.result && <p className="pop text-sm text-good">✓ Downloaded · {st.result}</p>}
      </aside>
    </div>
  );
}
