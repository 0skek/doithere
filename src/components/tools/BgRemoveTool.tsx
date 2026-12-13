import { useEffect, useMemo, useRef, useState } from 'react';
import * as Comlink from 'comlink';
import DropZone from '../DropZone';
import BeforeAfter from '../BeforeAfter';
import MaskEditor from '../MaskEditor';
import type { ToolProps } from '../ToolApp';
import { Segmented } from '../controls';
import type { Backend, BgWorkerApi, LoadProgress, Quality } from '../../workers/bgRemove.worker';
import { assertSize, decodeToImageData } from '../../lib/decode';
import { baseName, downloadBlob, formatBytes } from '../../lib/files';

type Phase = 'idle' | 'loading-model' | 'working' | 'done' | 'error';
type BgMode = 'transparent' | 'white' | 'color';

let worker: Worker | null = null;
let remote: Comlink.Remote<BgWorkerApi> | null = null;
/** Rejects if the worker script can't start (blocked by headers, CSP, network). Comlink calls would otherwise wait forever. */
let workerFailed: Promise<never> | null = null;
const WORKER_START = 'worker-start';
const getWorker = () => {
  if (!remote) {
    const w = new Worker(new URL('../../workers/bgRemove.worker.ts', import.meta.url), { type: 'module' });
    workerFailed = new Promise<never>((_, reject) =>
      w.addEventListener('error', (e) => {
        console.error('[DoItHere] background-removal worker failed', e.message || e);
        reject(new Error(WORKER_START));
      }),
    );
    workerFailed.catch(() => {}); // only observed while a call is in flight
    worker = w;
    remote = Comlink.wrap<BgWorkerApi>(w);
  }
  return remote;
};
/** Race a worker call against the worker failing to start or crashing. */
const guard = <T,>(p: Promise<T>) => Promise.race([p, workerFailed!]);
/** After an out-of-memory error the WASM heap can't be trusted: start a fresh worker. */
const resetWorker = () => {
  worker?.terminate();
  worker = null;
  remote = null;
  workerFailed = null;
};

const QUALITY_KEY = 'dih:bg-quality';
/** Best unless the device is short on memory or the user asked to save data. */
function defaultQuality(): Quality {
  try {
    const saved = localStorage.getItem(QUALITY_KEY);
    if (saved === 'best' || saved === 'light') return saved;
  } catch {
    /* storage disabled */
  }
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  if (nav.connection?.saveData || (nav.deviceMemory !== undefined && nav.deviceMemory < 4)) return 'light';
  return 'best';
}

// Sizes as the progress bar shows them (MiB), so the numbers match.
const QUALITY_INFO: Record<Quality, string> = {
  best: 'Any subject — people, pets, products, even blurry photos. 94 MB download, once.',
  light: 'People only. 12–25 MB download, once. For slow connections or older phones.',
};

/** Large inputs are processed at <= 2048 px on the long side; the model's own input is far smaller anyway. */
const MAX_SIDE = 2048;

function downscale(img: ImageData): ImageData {
  const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
  if (scale === 1) return img;
  const src = new OffscreenCanvas(img.width, img.height);
  src.getContext('2d')!.putImageData(img, 0, 0);
  const w = Math.round(img.width * scale);
  const h = Math.round(img.height * scale);
  const dst = new OffscreenCanvas(w, h);
  const ctx = dst.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}

async function toBlob(cut: ImageData, mode: BgMode, color: string): Promise<Blob> {
  const c = new OffscreenCanvas(cut.width, cut.height);
  const ctx = c.getContext('2d')!;
  const layer = new OffscreenCanvas(cut.width, cut.height);
  layer.getContext('2d')!.putImageData(cut, 0, 0);
  if (mode !== 'transparent') {
    ctx.fillStyle = mode === 'white' ? '#ffffff' : color;
    ctx.fillRect(0, 0, c.width, c.height);
  }
  ctx.drawImage(layer, 0, 0);
  return mode === 'transparent' ? c.convertToBlob({ type: 'image/png' }) : c.convertToBlob({ type: 'image/jpeg', quality: 0.95 });
}

export default function BgRemoveTool({ tool, initialFiles }: ToolProps) {
  const [file, setFile] = useState<File | null>(initialFiles[0] ?? null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [progress, setProgress] = useState<LoadProgress | null>(null);
  const [backend, setBackend] = useState<Backend | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cut, setCut] = useState<ImageData | null>(null); // AI result
  const [edited, setEdited] = useState<ImageData | null>(null); // after brush touch-ups
  const [view, setView] = useState<'compare' | 'touchup'>('compare');
  const [took, setTook] = useState<number | null>(null);
  const [mode, setMode] = useState<BgMode>('transparent');
  const [color, setColor] = useState('#2b5cff');
  const [result, setResult] = useState<Blob | null>(null);
  const runId = useRef(0);
  const [attempt, setAttempt] = useState(0);
  const [quality, setQualityState] = useState<Quality>(defaultQuality);
  const [fellBack, setFellBack] = useState(false);
  const setQuality = (q: Quality) => {
    setQualityState(q);
    setFellBack(false);
    try {
      localStorage.setItem(QUALITY_KEY, q);
    } catch {
      /* storage disabled */
    }
  };

  const beforeUrl = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  const afterUrl = useMemo(() => (result ? URL.createObjectURL(result) : null), [result]);
  useEffect(() => () => void (beforeUrl && URL.revokeObjectURL(beforeUrl)), [beforeUrl]);
  useEffect(() => () => void (afterUrl && URL.revokeObjectURL(afterUrl)), [afterUrl]);

  useEffect(() => {
    if (!file) return;
    const id = ++runId.current;
    let stage: 'model' | 'inference' = 'model';
    const attemptRun = async (q: Quality) => {
      stage = 'model';
      setPhase('loading-model');
      setProgress(null);
      const w = getWorker();
      const b = await guard(w.load(q, Comlink.proxy((p: LoadProgress) => id === runId.current && setProgress(p))));
      if (id !== runId.current) return null;
      setBackend(b);
      stage = 'inference';
      setPhase('working');
      const full = await decodeToImageData(file);
      assertSize(full.width, full.height);
      const img = downscale(full);
      const t0 = performance.now();
      const out = await guard(w.remove(Comlink.transfer(img, [img.data.buffer])));
      return { out, ms: performance.now() - t0 };
    };

    (async () => {
      setError(null);
      setCut(null);
      setEdited(null);
      setResult(null);
      try {
        let r;
        try {
          r = await attemptRun(quality);
        } catch (e) {
          // Best model too heavy for this device (usually out of memory): retry once with Light.
          // A worker that can't start won't start for Light either.
          if (quality !== 'best' || id !== runId.current || (e as Error).message === WORKER_START) throw e;
          console.warn('Best model failed, falling back to Light', e);
          resetWorker();
          setFellBack(true);
          r = await attemptRun('light');
        }
        if (!r || id !== runId.current) return;
        setTook(r.ms);
        setCut(r.out);
        setPhase('done');
      } catch (e) {
        if (id !== runId.current) return;
        resetWorker();
        const msg = (e as Error).message || '';
        setError(
          msg === WORKER_START
            ? "The AI engine couldn't start in this browser. Reload the page; if it keeps happening, try an up-to-date Chrome, Edge or Firefox."
            : stage === 'model'
            ? "Couldn't download the AI model. Check your connection (or any content blocker) and try again."
            : msg || 'Background removal failed.',
        );
        setPhase('error');
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, attempt, quality]);

  const finalCut = edited ?? cut;
  useEffect(() => {
    if (finalCut) toBlob(finalCut, mode, color).then(setResult);
  }, [finalCut, mode, color]);

  if (!file) {
    return (
      <div className="space-y-3">
        <DropZone accept={tool.accepts} multiple={false} onFiles={(f) => setFile(f[0])} />
        {tool.modelNote && <p className="text-center text-xs text-muted">{tool.modelNote}</p>}
      </div>
    );
  }

  const pct = progress && progress.total ? Math.round((progress.loaded / progress.total) * 100) : 0;

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
      <div className="space-y-4">
        <DropZone accept={tool.accepts} multiple={false} onFiles={(f) => setFile(f[0])} compact />
        {phase === 'done' && cut ? (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <div className="w-64">
                <Segmented
                  label="View"
                  value={view}
                  options={[
                    ['compare', 'Compare'],
                    ['touchup', 'Touch up'],
                  ]}
                  onChange={setView}
                />
              </div>
              {view === 'compare' && <p className="mt-6 text-xs text-muted">Missed a bit, or kept too much? Use Touch up to erase or paint pixels back.</p>}
            </div>
            {view === 'touchup' ? (
              <MaskEditor source={cut} backdrop={{ mode, color }} onChange={setEdited} />
            ) : (
              beforeUrl && afterUrl && <BeforeAfter before={beforeUrl} after={afterUrl} checker={mode === 'transparent'} />
            )}
          </>
        ) : (
          <div className="panel grid min-h-80 place-items-center p-8 text-center">
            {phase === 'error' ? (
              <div className="max-w-sm">
                <p className="text-bad">{error}</p>
                <button className="btn mt-4" onClick={() => setAttempt((a) => a + 1)}>
                  Try again
                </button>
              </div>
            ) : (
              <div className="w-full max-w-sm">
                <p className="font-medium">{phase === 'loading-model' ? 'Loading the AI model…' : 'Cutting out the subject…'}</p>
                <p className="mt-1 text-sm text-muted">
                  {phase === 'loading-model'
                    ? progress
                      ? `${formatBytes(progress.loaded)} of ${formatBytes(progress.total)} — only the first time`
                      : 'Checking your browser cache'
                    : `Running on your ${backend === 'webgpu' ? 'GPU (WebGPU)' : 'CPU (WebAssembly)'}`}
                </p>
                <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-line">
                  <div
                    className={`h-full bg-accent transition-[width] duration-300 ${phase === 'working' ? 'w-1/3 animate-[slide_1.1s_ease-in-out_infinite]' : ''}`}
                    style={phase === 'loading-model' ? { width: `${pct}%` } : undefined}
                  />
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <aside className="panel h-fit space-y-5 p-5">
        <div>
          <Segmented
            label="Model"
            value={quality}
            options={[
              ['best', 'Best'],
              ['light', 'Light'],
            ]}
            onChange={setQuality}
          />
          <p className="mt-2 text-xs text-muted">{QUALITY_INFO[quality]}</p>
          {fellBack && (
            <p className="pop mt-2 text-xs text-bad">The Best model couldn't run on this device, so the Light one was used. It works best on people.</p>
          )}
        </div>
        <Segmented
          label="Background"
          value={mode}
          options={[
            ['transparent', 'None'],
            ['white', 'White'],
            ['color', 'Colour'],
          ]}
          onChange={setMode}
        />
        {mode === 'color' && (
          <label className="flex items-center gap-3 text-sm">
            <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="h-9 w-12 cursor-pointer rounded border border-line bg-transparent" />
            <span className="font-mono">{color}</span>
          </label>
        )}
        <button className="btn btn-primary w-full" disabled={!result} onClick={() => result && downloadBlob(result, `${baseName(file.name)}-no-bg.${mode === 'transparent' ? 'png' : 'jpg'}`)}>
          Download {mode === 'transparent' ? 'PNG' : 'JPG'}
        </button>
        {phase === 'done' && cut && (
          <p className="font-mono text-xs text-muted">
            {cut.width}×{cut.height} · {took ? `${(took / 1000).toFixed(1)} s` : ''} on {backend === 'webgpu' ? 'GPU' : 'CPU'}
          </p>
        )}
      </aside>
    </div>
  );
}
