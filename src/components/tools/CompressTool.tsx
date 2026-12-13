import { useState } from 'react';
import DropZone from '../DropZone';
import Results, { type Job } from '../Results';
import { useBatch } from '../useBatch';
import type { ToolProps } from '../ToolApp';
import { decodeToImageData, assertSize } from '../../lib/decode';
import { compressToSize, encodeImage } from '../../lib/imageClient';
import { FORMAT_EXT, FORMAT_MIME, formatFromMime, withExt, type OutFormat } from '../../lib/files';
import { FormatSelect, Segmented, Slider, qualityWord } from '../controls';
import { makeSampleImage } from '../../lib/sample';

type Mode = 'quality' | 'target';
type FormatChoice = 'auto' | OutFormat;

interface Settings {
  mode: Mode;
  quality: number;
  targetKb: number;
  format: FormatChoice;
}

const TARGET_PRESETS = [20, 50, 100, 200, 500];

async function process(job: Job, s: Settings): Promise<Partial<Job>> {
  const img = await decodeToImageData(job.file);
  assertSize(img.width, img.height);
  const { width, height } = img;
  // GIF/BMP/HEIC have no sensible "same format" output: GIF -> PNG (often flat art), the rest -> JPG.
  const format: OutFormat = s.format !== 'auto' ? s.format : job.file.type === 'image/gif' ? 'png' : formatFromMime(job.file.type);
  const outName = withExt(job.file.name, FORMAT_EXT[format], '-compressed');

  if (s.mode === 'target') {
    const r = await compressToSize(img, format, s.targetKb * 1024);
    const scaled = r.width !== width || r.height !== height;
    const note = !r.hitTarget
      ? `could not reach ${s.targetKb} KB`
      : [format !== 'png' && `quality ${r.quality}`, scaled && `scaled to ${r.width}×${r.height}`].filter(Boolean).join(', ');
    return { out: new Blob([r.buffer], { type: FORMAT_MIME[format] }), outName, note };
  }

  const buf = await encodeImage(img, format, s.quality);
  const out = new Blob([buf], { type: FORMAT_MIME[format] });
  // Never hand back a bigger file in the same format - the original was already well compressed.
  if (out.size >= job.file.size && job.file.type === FORMAT_MIME[format]) {
    return { out: job.file, outName: job.file.name, note: 'already optimal — kept original' };
  }
  return { out, outName, note: `${width}×${height}` };
}

export default function CompressTool({ tool, initialFiles }: ToolProps) {
  const [s, setS] = useState<Settings>({ mode: 'quality', quality: 75, targetKb: 50, format: 'auto' });
  const { jobs, add, clear } = useBatch(process, s, initialFiles);

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
      <div className="space-y-4">
        <DropZone accept={tool.accepts} multiple onFiles={add} compact={jobs.length > 0} sample={makeSampleImage} />
        {jobs.length > 0 && <Results jobs={jobs} zipName="compressed.zip" onClear={clear} />}
      </div>

      <aside className="panel h-fit space-y-5 p-5">
        <Segmented
          label="Mode"
          value={s.mode}
          options={[
            ['quality', 'Quality'],
            ['target', 'Target size'],
          ]}
          onChange={(mode) => setS({ ...s, mode })}
        />

        {s.mode === 'quality' ? (
          <div>
            <Slider
              label="Quality"
              value={s.quality}
              min={20}
              max={95}
              onChange={(quality) => setS({ ...s, quality })}
              describe={qualityWord}
              ends={['Smaller file', 'Sharper image']}
            />
            <span className="mt-2 block text-xs text-muted">75 is a good default. PNG ignores this and is compressed losslessly.</span>
          </div>
        ) : (
          <div>
            <p className="label mb-2">Max file size</p>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={5}
                max={20000}
                value={s.targetKb}
                onChange={(e) => setS({ ...s, targetKb: Math.max(5, +e.target.value || 5) })}
                className="field font-mono"
                aria-label="Max file size in KB"
              />
              <span className="text-sm text-muted">KB</span>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {TARGET_PRESETS.map((kb) => (
                <button
                  key={kb}
                  onClick={() => setS({ ...s, targetKb: kb })}
                  className={`rounded-md border px-2 py-1 font-mono text-xs transition-all active:scale-95 ${s.targetKb === kb ? 'border-ink bg-ink text-paper' : 'border-line text-muted hover:border-ink/50 hover:text-ink'}`}
                >
                  {kb} KB
                </button>
              ))}
            </div>
          </div>
        )}

        <FormatSelect value={s.format} onChange={(format) => setS({ ...s, format })} allowAuto />
      </aside>
    </div>
  );
}
