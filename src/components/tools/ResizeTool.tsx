import { useState } from 'react';
import { Pica } from 'pica';
import DropZone from '../DropZone';
import Results, { type Job } from '../Results';
import { useBatch } from '../useBatch';
import type { ToolProps } from '../ToolApp';
import { FormatSelect, Segmented, Slider } from '../controls';
import { makeSampleImage } from '../../lib/sample';
import { assertSize, decodeToBitmap } from '../../lib/decode';
import { encodeImage } from '../../lib/imageClient';
import { FORMAT_EXT, FORMAT_MIME, formatFromMime, withExt, type OutFormat } from '../../lib/files';

type Mode = 'pixels' | 'percent' | 'preset';

interface Settings {
  mode: Mode;
  width: number;
  height: number;
  lock: boolean;
  percent: number;
  preset: string;
  format: 'auto' | OutFormat;
}

// Preset = exact output canvas; the image is centre-cropped to fill it.
const PRESETS: Record<string, { label: string; w: number; h: number }> = {
  'ig-square': { label: 'Instagram post', w: 1080, h: 1080 },
  'ig-portrait': { label: 'Instagram 4:5', w: 1080, h: 1350 },
  story: { label: 'Story / Reel', w: 1080, h: 1920 },
  'yt-thumb': { label: 'YouTube thumb', w: 1280, h: 720 },
  'li-banner': { label: 'LinkedIn banner', w: 1584, h: 396 },
  'x-header': { label: 'X header', w: 1500, h: 500 },
  'hd': { label: 'Full HD', w: 1920, h: 1080 },
};

let pica: Pica | null = null;

/** Source rect + output size for the chosen mode. Width-only / height-only keeps the ratio. */
function plan(w: number, h: number, s: Settings) {
  if (s.mode === 'percent') {
    const f = s.percent / 100;
    return { sx: 0, sy: 0, sw: w, sh: h, ow: Math.max(1, Math.round(w * f)), oh: Math.max(1, Math.round(h * f)) };
  }
  if (s.mode === 'preset') {
    const p = PRESETS[s.preset];
    const scale = Math.max(p.w / w, p.h / h);
    const sw = p.w / scale;
    const sh = p.h / scale;
    return { sx: (w - sw) / 2, sy: (h - sh) / 2, sw, sh, ow: p.w, oh: p.h };
  }
  let ow = s.width || 0;
  let oh = s.height || 0;
  if (s.lock || !ow || !oh) {
    // With the lock on, width wins; height follows the source ratio.
    if (ow) oh = Math.round((ow * h) / w);
    else if (oh) ow = Math.round((oh * w) / h);
    else [ow, oh] = [w, h];
  }
  return { sx: 0, sy: 0, sw: w, sh: h, ow: Math.max(1, ow), oh: Math.max(1, oh) };
}

async function process(job: Job, s: Settings): Promise<Partial<Job>> {
  const bmp = await decodeToBitmap(job.file);
  try {
    const p = plan(bmp.width, bmp.height, s);
    assertSize(p.ow, p.oh);

    // Crop first (cheap canvas copy), then high-quality resample with pica.
    const src = document.createElement('canvas');
    src.width = Math.round(p.sw);
    src.height = Math.round(p.sh);
    src.getContext('2d')!.drawImage(bmp, p.sx, p.sy, p.sw, p.sh, 0, 0, src.width, src.height);

    const dst = document.createElement('canvas');
    dst.width = p.ow;
    dst.height = p.oh;
    pica ??= new Pica({ features: ['js', 'wasm', 'ww'] });
    await pica.resize(src, dst, { filter: 'lanczos3', unsharpAmount: p.ow < src.width ? 60 : 0, unsharpRadius: 0.6, unsharpThreshold: 2 });

    const img = dst.getContext('2d')!.getImageData(0, 0, p.ow, p.oh);
    const format: OutFormat = s.format !== 'auto' ? s.format : formatFromMime(job.file.type);
    const buf = await encodeImage(img, format, 88);
    return {
      out: new Blob([buf], { type: FORMAT_MIME[format] }),
      outName: withExt(job.file.name, FORMAT_EXT[format], `-${p.ow}x${p.oh}`),
      note: `${bmp.width}×${bmp.height} → ${p.ow}×${p.oh}`,
    };
  } finally {
    bmp.close();
  }
}

export default function ResizeTool({ tool, initialFiles }: ToolProps) {
  const [s, setS] = useState<Settings>({ mode: 'pixels', width: 1200, height: 0, lock: true, percent: 50, preset: 'ig-square', format: 'auto' });
  const { jobs, add, clear } = useBatch(process, s, initialFiles);

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
      <div className="space-y-4">
        <DropZone accept={tool.accepts} multiple onFiles={add} compact={jobs.length > 0} sample={makeSampleImage} />
        {jobs.length > 0 && <Results jobs={jobs} zipName="resized.zip" onClear={clear} />}
      </div>

      <aside className="panel h-fit space-y-5 p-5">
        <Segmented
          label="Resize by"
          value={s.mode}
          options={[
            ['pixels', 'Pixels'],
            ['percent', 'Percent'],
            ['preset', 'Preset'],
          ]}
          onChange={(mode) => setS({ ...s, mode })}
        />

        {s.mode === 'pixels' && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <label>
                <span className="label mb-1 block">Width</span>
                <input type="number" min={0} className="field font-mono" value={s.width || ''} placeholder="auto" onChange={(e) => setS({ ...s, width: +e.target.value })} />
              </label>
              <label>
                <span className="label mb-1 block">Height</span>
                <input
                  type="number"
                  min={0}
                  className="field font-mono disabled:opacity-50"
                  value={s.lock ? '' : s.height || ''}
                  placeholder="auto"
                  disabled={s.lock && s.width > 0}
                  onChange={(e) => setS({ ...s, height: +e.target.value })}
                />
              </label>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={s.lock} onChange={(e) => setS({ ...s, lock: e.target.checked })} className="accent-[var(--color-accent)]" />
              Keep aspect ratio
            </label>
          </div>
        )}

        {s.mode === 'percent' && (
          <div>
            <Slider label="Scale" value={s.percent} min={5} max={200} step={5} suffix="%" onChange={(percent) => setS({ ...s, percent })} ends={['Smaller', 'Bigger']} />
            <div className="mt-3 flex gap-1.5">
              {[25, 50, 75, 150].map((p) => (
                <button
                  key={p}
                  onClick={() => setS({ ...s, percent: p })}
                  className={`flex-1 rounded-md border py-1 font-mono text-xs transition-all active:scale-95 ${s.percent === p ? 'border-ink bg-ink text-paper' : 'border-line text-muted hover:border-ink/50 hover:text-ink'}`}
                >
                  {p}%
                </button>
              ))}
            </div>
          </div>
        )}

        {s.mode === 'preset' && (
          <div>
            <p className="label mb-2">Preset</p>
            <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Preset">
              {Object.entries(PRESETS).map(([k, p]) => {
                const on = s.preset === k;
                // Shape preview drawn at the preset's real aspect ratio, fitted to a 28×28 box.
                const r = p.w / p.h;
                const bw = r >= 1 ? 28 : 28 * r;
                const bh = r >= 1 ? 28 / r : 28;
                return (
                  <button
                    key={k}
                    role="radio"
                    aria-checked={on}
                    onClick={() => setS({ ...s, preset: k })}
                    className={`group flex items-center gap-2 rounded-lg border p-2 text-left transition-all active:scale-[0.97] ${on ? 'border-ink bg-paper' : 'border-line hover:border-ink/50'}`}
                  >
                    <span className="grid h-8 w-8 shrink-0 place-items-center">
                      <span
                        className={`block rounded-[3px] border-2 transition-all duration-300 ${on ? 'border-accent bg-accent/15' : 'border-muted/60 group-hover:border-ink'}`}
                        style={{ width: bw, height: bh }}
                      />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs leading-tight font-medium">{p.label}</span>
                      <span className="block font-mono text-[10px] text-muted">
                        {p.w}×{p.h}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
            <span className="mt-2 block text-xs text-muted">Centre-cropped to fill the exact size.</span>
          </div>
        )}

        <FormatSelect value={s.format} onChange={(format) => setS({ ...s, format })} allowAuto />
      </aside>
    </div>
  );
}
