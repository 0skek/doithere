import { useState } from 'react';
import DropZone from '../DropZone';
import Results, { type Job } from '../Results';
import { useBatch } from '../useBatch';
import type { ToolProps } from '../ToolApp';
import { FormatSelect, Slider, qualityWord } from '../controls';
import { makeSampleImage } from '../../lib/sample';
import { assertSize, decodeToImageData } from '../../lib/decode';
import { encodeImage } from '../../lib/imageClient';
import { FORMAT_EXT, FORMAT_MIME, withExt, type OutFormat } from '../../lib/files';

interface Settings {
  format: OutFormat;
  quality: number;
}

async function process(job: Job, s: Settings): Promise<Partial<Job>> {
  const img = await decodeToImageData(job.file);
  assertSize(img.width, img.height);
  const { width, height } = img;

  // JPG has no alpha: flatten transparent pixels onto white instead of the encoder's black.
  if (s.format === 'jpeg') {
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const a = d[i + 3] / 255;
      if (a < 1) {
        d[i] = d[i] * a + 255 * (1 - a);
        d[i + 1] = d[i + 1] * a + 255 * (1 - a);
        d[i + 2] = d[i + 2] * a + 255 * (1 - a);
        d[i + 3] = 255;
      }
    }
  }

  const buf = await encodeImage(img, s.format, s.quality);
  return {
    out: new Blob([buf], { type: FORMAT_MIME[s.format] }),
    outName: withExt(job.file.name, FORMAT_EXT[s.format]),
    note: `${width}×${height}`,
  };
}

export default function ConvertTool({ tool, initialFiles }: ToolProps) {
  const [s, setS] = useState<Settings>({ format: 'jpeg', quality: 90 });
  const { jobs, add, clear } = useBatch(process, s, initialFiles);

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
      <div className="space-y-4">
        <DropZone accept={tool.accepts} multiple onFiles={add} compact={jobs.length > 0} sample={makeSampleImage} />
        {jobs.length > 0 && <Results jobs={jobs} zipName="converted.zip" onClear={clear} />}
      </div>
      <aside className="panel h-fit space-y-5 p-5">
        <FormatSelect value={s.format} onChange={(format) => setS({ ...s, format })} />
        {s.format !== 'png' ? (
          <Slider label="Quality" value={s.quality} min={40} max={100} onChange={(quality) => setS({ ...s, quality })} describe={qualityWord} ends={['Smaller file', 'Sharper image']} />
        ) : (
          <p className="text-xs text-muted">PNG is lossless — no quality setting.</p>
        )}
        {s.format === 'jpeg' && <p className="text-xs text-muted">Transparent areas become white (JPG has no transparency).</p>}
      </aside>
    </div>
  );
}
