import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import BeforeAfter from './BeforeAfter';
import { downloadBlob, downloadZip, formatBytes } from '../lib/files';

export type JobStatus = 'queued' | 'working' | 'done' | 'error';

export interface Job {
  id: string;
  file: File;
  status: JobStatus;
  out?: Blob;
  outName?: string;
  note?: string;
  error?: string;
  /** Tool-specific extra output (e.g. parsed metadata). */
  data?: unknown;
}

let seq = 0;
export const newJob = (file: File): Job => ({ id: `j${++seq}`, file, status: 'queued' });

// Formats every current browser can show in <img> (HEIC can't be compared side by side).
const VIEWABLE = ['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif', 'image/bmp'];

const reducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

function useObjectUrl(blob: Blob | undefined) {
  const url = useMemo(() => (blob ? URL.createObjectURL(blob) : undefined), [blob]);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);
  return url;
}

/** Eases a number towards its target, so totals tick up instead of jumping. */
function useCountUp(target: number, ms = 600) {
  const [v, setV] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    if (reducedMotion()) return setV(target);
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / ms);
      const e = 1 - Math.pow(1 - k, 3);
      const cur = a + (target - a) * e;
      from.current = cur;
      setV(cur);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}

const BURST_COLORS = ['var(--color-accent)', 'var(--color-good)', 'var(--color-ink)', '#f5a524'];

function Burst() {
  // Random once per burst: the initializer runs only on mount.
  const [parts] = useState(
    () =>
      Array.from({ length: 16 }, (_, i) => {
        const angle = (i / 16) * Math.PI * 2 + Math.random() * 0.4;
        const dist = 28 + Math.random() * 34;
        return {
          '--dx': `${Math.cos(angle) * dist}px`,
          '--dy': `${Math.sin(angle) * dist}px`,
          '--rot': `${Math.random() * 360}deg`,
          background: BURST_COLORS[i % BURST_COLORS.length],
          animationDelay: `${Math.random() * 60}ms`,
        } as CSSProperties;
      }),
  );
  if (reducedMotion()) return null;
  return (
    <span aria-hidden="true" className="pointer-events-none absolute inset-0">
      {parts.map((style, i) => (
        <span key={i} className="burst-particle" style={style} />
      ))}
    </span>
  );
}

function Delta({ from, to }: { from: number; to: number }) {
  if (to < from) return <span className="ml-1.5 whitespace-nowrap text-good">−{Math.round((1 - to / from) * 100)}%</span>;
  if (to > from) return <span className="ml-1.5 whitespace-nowrap text-bad">+{Math.round((to / from - 1) * 100)}%</span>;
  return null;
}

function CompareDialog({ job, onClose }: { job: Job; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const before = useObjectUrl(job.file);
  const after = useObjectUrl(job.out);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && ref.current?.close()}
      className="pop m-auto w-[min(960px,94vw)] max-w-none rounded-2xl border border-line bg-card p-0 text-ink"
    >
      <div className="flex items-center gap-3 border-b border-line px-4 py-3">
        <p className="min-w-0 flex-1 truncate text-sm font-medium">{job.outName}</p>
        <p className="hidden font-mono text-xs text-muted sm:block">Drag to compare</p>
        <button className="btn py-1" onClick={() => ref.current?.close()} aria-label="Close">
          Esc
        </button>
      </div>
      <div className="p-3">
        {before && after && (
          <BeforeAfter
            before={before}
            after={after}
            checker
            beforeLabel={`Before · ${formatBytes(job.file.size)}`}
            afterLabel={`After · ${formatBytes(job.out!.size)}`}
          />
        )}
      </div>
    </dialog>
  );
}

function Row({ job: j, onCompare, index }: { job: Job; onCompare: () => void; index: number }) {
  const thumb = useObjectUrl(j.out);
  const [saved, setSaved] = useState(false);
  const canCompare = !!j.out && VIEWABLE.includes(j.file.type) && j.out.type.startsWith('image/');

  return (
    <li className="rise relative" style={{ animationDelay: `${Math.min(index, 8) * 40}ms` }}>
      <div className="flex items-center gap-3 px-4 py-3">
        {thumb ? (
          <button
            onClick={onCompare}
            disabled={!canCompare}
            title={canCompare ? 'Compare before and after' : undefined}
            className="group/t pop relative h-12 w-12 shrink-0 overflow-hidden rounded-md border border-line enabled:hover:border-ink"
          >
            <img src={thumb} alt="" className="h-full w-full object-cover transition-transform duration-300 group-hover/t:scale-110" />
            {canCompare && (
              <span className="absolute inset-0 grid place-items-center bg-ink/55 font-mono text-[10px] text-paper opacity-0 transition-opacity group-hover/t:opacity-100">
                ⇆
              </span>
            )}
          </button>
        ) : (
          <div className={`h-12 w-12 shrink-0 rounded-md bg-line/60 ${j.status === 'error' ? '' : 'animate-pulse'}`} />
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{j.outName ?? j.file.name}</p>
          <p className="font-mono text-xs text-muted">
            {j.status === 'done' && j.out ? (
              <span className="fade-in">
                <span className="whitespace-nowrap">
                  {formatBytes(j.file.size)} → <span className="text-ink">{formatBytes(j.out.size)}</span>
                </span>
                <Delta from={j.file.size} to={j.out.size} />
                {j.note && <span className="ml-2">· {j.note}</span>}
              </span>
            ) : j.status === 'error' ? (
              <span className="text-bad">{j.error}</span>
            ) : (
              <span>{j.status === 'working' ? 'Processing…' : 'Waiting…'}</span>
            )}
          </p>
        </div>
        {canCompare && (
          <button className="btn hidden sm:inline-flex" onClick={onCompare}>
            Compare
          </button>
        )}
        {j.out && (
          <button
            className={`btn min-w-[6.5rem] ${saved ? 'border-good text-good' : ''}`}
            onClick={() => {
              downloadBlob(j.out!, j.outName!);
              setSaved(true);
              setTimeout(() => setSaved(false), 1600);
            }}
          >
            {saved ? <span className="pop">✓ Saved</span> : 'Download'}
          </button>
        )}
      </div>
      {(j.status === 'working' || j.status === 'queued') && <div className={`working-bar absolute inset-x-0 bottom-0 ${j.status === 'queued' ? 'opacity-40' : ''}`} />}
    </li>
  );
}

export default function Results({ jobs, zipName, onClear }: { jobs: Job[]; zipName: string; onClear: () => void }) {
  const done = jobs.filter((j) => j.status === 'done' && j.out);
  const inBytes = done.reduce((s, j) => s + j.file.size, 0);
  const outBytes = done.reduce((s, j) => s + (j.out?.size ?? 0), 0);
  const busy = jobs.some((j) => j.status === 'queued' || j.status === 'working');
  const settled = jobs.filter((j) => j.status === 'done' || j.status === 'error').length;

  const savedBytes = useCountUp(Math.max(0, inBytes - outBytes));
  const savedPct = useCountUp(inBytes && outBytes < inBytes ? (1 - outBytes / inBytes) * 100 : 0);

  const [compare, setCompare] = useState<Job | null>(null);
  const [zipping, setZipping] = useState(false);

  // Celebrate when new files finish (busy -> idle). Settings re-runs on the same files stay quiet.
  const [burst, setBurst] = useState(0);
  const wasBusy = useRef(busy);
  const celebratedFor = useRef(0);
  useEffect(() => {
    if (wasBusy.current && !busy && done.length && jobs.length > celebratedFor.current) {
      celebratedFor.current = jobs.length;
      setBurst((b) => b + 1);
    }
    if (!jobs.length) celebratedFor.current = 0;
    wasBusy.current = busy;
  }, [busy, done.length, jobs.length]);

  return (
    <div className="panel overflow-hidden">
      <div className="h-1 bg-line/40">
        <div
          className={`h-full transition-all duration-500 ease-out ${busy ? 'bg-accent' : 'bg-good'}`}
          style={{ width: `${jobs.length ? (settled / jobs.length) * 100 : 0}%` }}
        />
      </div>
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
        <div className="relative text-sm">
          {burst > 0 && <Burst key={burst} />}
          {busy ? (
            <p>
              <span className="font-medium">
                {settled}/{jobs.length}
              </span>{' '}
              <span className="text-muted">done</span>
            </p>
          ) : (
            <p key={burst} className={burst ? 'pop' : ''}>
              <span className="font-medium">{done.length === jobs.length ? 'All done' : `${done.length}/${jobs.length} done`}</span>
              {inBytes > outBytes && done.length > 0 && <span className="text-muted"> · saved {formatBytes(Math.round(savedBytes))}</span>}
            </p>
          )}
        </div>
        {done.length > 0 && (
          <span className="font-mono text-xs text-muted">
            {formatBytes(inBytes)} → {formatBytes(outBytes)}
            {outBytes < inBytes && <span className="ml-1.5 text-good">−{Math.round(savedPct)}%</span>}
          </span>
        )}
        <div className="ml-auto flex gap-2">
          <button className="btn" onClick={onClear} disabled={busy}>
            Clear
          </button>
          {done.length > 1 && (
            <button
              className="btn btn-primary"
              disabled={busy || zipping}
              onClick={async () => {
                setZipping(true);
                try {
                  await downloadZip(done.map((j) => ({ name: j.outName!, blob: j.out! })), zipName);
                } finally {
                  setZipping(false);
                }
              }}
            >
              {zipping ? 'Zipping…' : 'Download all (ZIP)'}
            </button>
          )}
        </div>
      </div>
      <ul className="divide-y divide-line">
        {jobs.map((j, i) => (
          <Row key={j.id} job={j} index={i} onCompare={() => setCompare(j)} />
        ))}
      </ul>
      {compare && <CompareDialog job={compare} onClose={() => setCompare(null)} />}
    </div>
  );
}

/** Shared state + runner for batch tools. */
export function useJobs() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const patch = (id: string, p: Partial<Job>) => setJobs((js) => js.map((j) => (j.id === id ? { ...j, ...p } : j)));
  return { jobs, setJobs, patch };
}
