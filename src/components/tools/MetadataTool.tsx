import { useState } from 'react';
import exifr from 'exifr';
import DropZone from '../DropZone';
import { type Job } from '../Results';
import { useBatch } from '../useBatch';
import type { ToolProps } from '../ToolApp';
import { decodeToImageData } from '../../lib/decode';
import { encodeImage } from '../../lib/imageClient';
import { stripJpeg, stripPng } from '../../lib/stripMetadata';
import { downloadBlob, downloadZip, formatBytes, withExt } from '../../lib/files';

interface Findings {
  gps?: { lat: number; lon: number };
  device?: string;
  taken?: string;
  software?: string;
  author?: string;
  tagCount: number;
  all: [string, string][];
  method: 'lossless' | 're-encoded';
}

interface Settings {
  keepIcc: boolean;
}

function show(v: unknown): string {
  if (v instanceof Date) return v.toLocaleString();
  if (v instanceof Uint8Array || ArrayBuffer.isView(v)) return `(${(v as Uint8Array).byteLength} bytes binary)`;
  if (Array.isArray(v)) return v.length > 8 ? `[${v.length} values]` : v.map(show).join(', ');
  if (typeof v === 'object' && v) return JSON.stringify(v).slice(0, 120);
  return String(v);
}

async function readFindings(file: File): Promise<Omit<Findings, 'method'>> {
  // exifr reads EXIF/GPS/XMP/IPTC; it returns undefined when there's nothing.
  const tags = (await exifr.parse(file, { tiff: true, exif: true, gps: true, xmp: true, iptc: true, icc: false, mergeOutput: true }).catch(() => undefined)) as
    | Record<string, unknown>
    | undefined;
  if (!tags) return { tagCount: 0, all: [] };
  const lat = tags.latitude as number | undefined;
  const lon = tags.longitude as number | undefined;
  const device = [tags.Make, tags.Model].filter(Boolean).join(' ') || undefined;
  const taken = (tags.DateTimeOriginal ?? tags.CreateDate) as Date | undefined;
  return {
    gps: typeof lat === 'number' && typeof lon === 'number' ? { lat, lon } : undefined,
    device,
    taken: taken ? show(taken) : undefined,
    software: tags.Software ? String(tags.Software) : undefined,
    author: (tags.Artist ?? tags.creator ?? tags.Copyright) ? show(tags.Artist ?? tags.creator ?? tags.Copyright) : undefined,
    tagCount: Object.keys(tags).length,
    all: Object.entries(tags).map(([k, v]) => [k, show(v)]),
  };
}

async function process(job: Job, s: Settings): Promise<Partial<Job>> {
  const f = job.file;
  const found = await readFindings(f);
  const orientation = (await exifr.orientation(f).catch(() => undefined)) ?? 1;

  let out: Blob;
  let method: Findings['method'] = 'lossless';
  let outName = withExt(f.name, f.name.split('.').pop() || 'jpg', '-clean');

  if (f.type === 'image/jpeg' && orientation === 1) {
    out = new Blob([stripJpeg(await f.arrayBuffer(), s.keepIcc) as BlobPart], { type: 'image/jpeg' });
  } else if (f.type === 'image/png') {
    out = new Blob([stripPng(await f.arrayBuffer()) as BlobPart], { type: 'image/png' });
  } else {
    // Rotated JPEGs, HEIC, WebP, AVIF: decode (which applies rotation) and re-encode at high quality.
    method = 're-encoded';
    const img = await decodeToImageData(f);
    const fmt = f.type === 'image/webp' ? 'webp' : f.type === 'image/avif' ? 'avif' : 'jpeg';
    out = new Blob([await encodeImage(img, fmt, 92)], { type: `image/${fmt}` });
    outName = withExt(f.name, fmt === 'jpeg' ? 'jpg' : fmt, '-clean');
  }
  return { out, outName, data: { ...found, method } satisfies Findings };
}

function Card({ job }: { job: Job }) {
  const [open, setOpen] = useState(false);
  const d = job.data as Findings | undefined;
  return (
    <li className="panel p-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{job.file.name}</p>
          <p className="font-mono text-xs text-muted">
            {job.status === 'error' ? (
              <span className="text-bad">{job.error}</span>
            ) : !d ? (
              'Reading…'
            ) : (
              <>
                {d.tagCount} metadata fields · {formatBytes(job.file.size)} → {formatBytes(job.out!.size)} · {d.method}
              </>
            )}
          </p>
        </div>
        {job.out && (
          <button className="btn btn-primary" onClick={() => downloadBlob(job.out!, job.outName!)}>
            Download clean copy
          </button>
        )}
      </div>

      {d && (
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          <Fact label="Location" value={d.gps ? `${d.gps.lat.toFixed(5)}, ${d.gps.lon.toFixed(5)}` : undefined} danger>
            {d.gps && (
              <a className="ml-2 underline underline-offset-2" href={`https://www.openstreetmap.org/?mlat=${d.gps.lat}&mlon=${d.gps.lon}#map=16/${d.gps.lat}/${d.gps.lon}`} target="_blank" rel="noreferrer noopener">
                see on map ↗
              </a>
            )}
          </Fact>
          <Fact label="Device" value={d.device} />
          <Fact label="Taken" value={d.taken} />
          <Fact label="Software / author" value={[d.software, d.author].filter(Boolean).join(' · ') || undefined} />
        </div>
      )}

      {d && d.all.length > 0 && (
        <div className="mt-3">
          <button className="text-sm text-muted hover:text-ink" onClick={() => setOpen(!open)}>
            {open ? '− Hide' : '+ Show'} all {d.all.length} fields
          </button>
          {open && (
            <div className="mt-2 max-h-72 overflow-auto rounded-lg border border-line">
              <table className="w-full text-left font-mono text-xs">
                <tbody>
                  {d.all.map(([k, v]) => (
                    <tr key={k} className="border-b border-line last:border-0">
                      <td className="w-1/3 px-3 py-1.5 text-muted">{k}</td>
                      <td className="break-all px-3 py-1.5">{v}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

function Fact({ label, value, danger, children }: { label: string; value?: string; danger?: boolean; children?: React.ReactNode }) {
  return (
    <div className={`rounded-lg border px-3 py-2 ${value && danger ? 'border-bad/50 bg-bad/5' : 'border-line'}`}>
      <p className="label">{label}</p>
      <p className={`mt-0.5 text-sm ${value ? '' : 'text-muted'}`}>
        {value ?? 'none found'}
        {children}
      </p>
    </div>
  );
}

export default function MetadataTool({ tool, initialFiles }: ToolProps) {
  const [s, setS] = useState<Settings>({ keepIcc: true });
  const { jobs, add, clear } = useBatch(process, s, initialFiles);
  const done = jobs.filter((j) => j.out);

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
      <div className="space-y-4">
        <DropZone accept={tool.accepts} multiple onFiles={add} compact={jobs.length > 0} />
        {jobs.length > 0 && (
          <>
            <div className="flex gap-2">
              <button className="btn" onClick={clear}>
                Clear
              </button>
              {done.length > 1 && (
                <button className="btn btn-primary" onClick={() => downloadZip(done.map((j) => ({ name: j.outName!, blob: j.out! })), 'clean-photos.zip')}>
                  Download all clean (ZIP)
                </button>
              )}
            </div>
            <ul className="space-y-3">
              {jobs.map((j) => (
                <Card key={j.id} job={j} />
              ))}
            </ul>
          </>
        )}
      </div>
      <aside className="panel h-fit space-y-4 p-5 text-sm">
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-0.5 accent-[var(--color-accent)]" checked={s.keepIcc} onChange={(e) => setS({ keepIcc: e.target.checked })} />
          <span>
            Keep colour profile
            <span className="block text-xs text-muted">Recommended. It holds no personal data and keeps colours accurate.</span>
          </span>
        </label>
        <p className="text-xs text-muted">JPG and PNG are cleaned losslessly. Rotated photos and other formats are re-encoded at high quality so they still display upright.</p>
      </aside>
    </div>
  );
}
