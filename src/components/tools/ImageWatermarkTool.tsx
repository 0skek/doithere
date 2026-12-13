import { useState } from 'react';
import DropZone from '../DropZone';
import Results, { type Job } from '../Results';
import { useBatch } from '../useBatch';
import type { ToolProps } from '../ToolApp';
import { FormatSelect, Segmented, Slider } from '../controls';
import { makeSampleImage } from '../../lib/sample';
import { assertSize, decodeToBitmap } from '../../lib/decode';
import { encodeImage } from '../../lib/imageClient';
import { FORMAT_EXT, FORMAT_MIME, formatFromMime, withExt, type OutFormat } from '../../lib/files';

/** Row (t/m/b) + column (l/c/r). */
type Spot = 'tl' | 'tc' | 'tr' | 'ml' | 'mc' | 'mr' | 'bl' | 'bc' | 'br';

interface Settings {
  text: string;
  layout: 'single' | 'tile';
  spot: Spot;
  /** Text height as a percent of the picture's shorter side. */
  size: number;
  opacity: number;
  colour: 'white' | 'black';
  format: OutFormat | 'auto';
}

const FONT = '"Bricolage Grotesque Variable", system-ui, sans-serif';
const SPOTS: Spot[] = ['tl', 'tc', 'tr', 'ml', 'mc', 'mr', 'bl', 'bc', 'br'];
const SPOT_NAME: Record<string, string> = { t: 'Top', m: 'Middle', b: 'Bottom', l: 'left', c: 'centre', r: 'right' };

async function process(job: Job, s: Settings): Promise<Partial<Job>> {
  await document.fonts.load(`600 40px ${FONT}`).catch(() => {});
  const bmp = await decodeToBitmap(job.file);
  assertSize(bmp.width, bmp.height);
  const W = bmp.width;
  const H = bmp.height;
  const out: OutFormat = s.format === 'auto' ? formatFromMime(job.file.type) : s.format;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  if (out === 'jpeg') {
    g.fillStyle = '#fff';
    g.fillRect(0, 0, W, H);
  }
  g.drawImage(bmp, 0, 0);
  bmp.close();

  const text = s.text.trim();
  if (text) {
    const px = Math.max(10, (Math.min(W, H) * s.size) / 100);
    g.font = `600 ${px}px ${FONT}`;
    g.globalAlpha = s.opacity / 100;
    g.fillStyle = s.colour === 'white' ? '#fff' : '#111';
    // A soft opposite-colour shadow keeps the text readable on busy photos.
    g.shadowColor = s.colour === 'white' ? 'rgb(0 0 0 / 0.5)' : 'rgb(255 255 255 / 0.55)';
    g.shadowBlur = px * 0.18;
    g.textBaseline = 'middle';
    const tw = g.measureText(text).width;

    if (s.layout === 'tile') {
      g.textAlign = 'center';
      const stepX = tw + px * 3;
      const stepY = px * 4.5;
      const diag = Math.hypot(W, H);
      g.translate(W / 2, H / 2);
      g.rotate(-Math.PI / 6);
      for (let y = -diag / 2, row = 0; y < diag / 2; y += stepY, row++)
        for (let x = -diag / 2 + (row % 2 ? stepX / 2 : 0); x < diag / 2; x += stepX) g.fillText(text, x, y);
    } else {
      const m = px * 0.9;
      const col = s.spot[1];
      const row = s.spot[0];
      g.textAlign = col === 'l' ? 'left' : col === 'r' ? 'right' : 'center';
      const x = col === 'l' ? m : col === 'r' ? W - m : W / 2;
      const y = row === 't' ? m + px / 2 : row === 'b' ? H - m - px / 2 : H / 2;
      g.fillText(text, x, y, W - 2 * m);
    }
  }

  const buf = await encodeImage(g.getImageData(0, 0, W, H), out, 90);
  c.width = c.height = 0;
  return { out: new Blob([buf], { type: FORMAT_MIME[out] }), outName: withExt(job.file.name, FORMAT_EXT[out], '-watermarked'), note: `${W}×${H}` };
}

export default function ImageWatermarkTool({ tool, initialFiles }: ToolProps) {
  const [s, setS] = useState<Settings>({ text: '© Your Name', layout: 'single', spot: 'br', size: 5, opacity: 70, colour: 'white', format: 'auto' });
  const set = <K extends keyof Settings>(k: K) => (v: Settings[K]) => setS((o) => ({ ...o, [k]: v }));
  const { jobs, add, clear } = useBatch(process, s, initialFiles);

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="space-y-4">
        <DropZone accept={tool.accepts} multiple onFiles={add} compact={jobs.length > 0} sample={makeSampleImage} />
        {jobs.length > 0 && <Results jobs={jobs} zipName="watermarked.zip" onClear={clear} />}
      </div>
      <aside className="panel h-fit space-y-5 p-5">
        <label className="block">
          <span className="label mb-2 block">Watermark text</span>
          <input className="field text-base" value={s.text} maxLength={80} onChange={(e) => set('text')(e.target.value)} placeholder="© Your Name" />
          <span className="mt-1 block text-xs text-muted">Any language works, including हिन्दी and தமிழ்.</span>
        </label>
        <Segmented
          label="Layout"
          value={s.layout}
          onChange={set('layout')}
          options={[
            ['single', 'Once'],
            ['tile', 'Repeat'],
          ]}
        />
        {s.layout === 'single' && (
          <div>
            <p className="label mb-2">Position</p>
            <div role="radiogroup" aria-label="Position" className="grid grid-cols-3 gap-1.5">
              {SPOTS.map((p) => {
                const on = s.spot === p;
                const name = p === 'mc' ? 'Centre' : `${SPOT_NAME[p[0]]} ${SPOT_NAME[p[1]]}`;
                return (
                  <button
                    key={p}
                    role="radio"
                    aria-checked={on}
                    aria-label={name}
                    title={name}
                    onClick={() => set('spot')(p)}
                    className={`grid h-11 rounded-md border p-2 transition-colors active:scale-95 ${on ? 'border-ink bg-card' : 'border-line hover:border-muted'}`}
                    style={{ justifyItems: p[1] === 'l' ? 'start' : p[1] === 'r' ? 'end' : 'center', alignItems: p[0] === 't' ? 'start' : p[0] === 'b' ? 'end' : 'center' }}
                  >
                    <span aria-hidden="true" className={`h-1.5 w-3 rounded-full ${on ? 'bg-accent' : 'bg-muted/60'}`} />
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <Slider label="Text size" value={s.size} min={2} max={15} step={0.5} suffix="%" onChange={set('size')} />
        <Slider label="Opacity" value={s.opacity} min={10} max={100} suffix="%" onChange={set('opacity')} ends={['Subtle', 'Solid']} />
        <Segmented
          label="Colour"
          value={s.colour}
          onChange={set('colour')}
          options={[
            ['white', 'White'],
            ['black', 'Black'],
          ]}
        />
        <FormatSelect value={s.format} onChange={set('format')} allowAuto />
      </aside>
    </div>
  );
}
