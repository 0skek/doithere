import { useEffect, useMemo, useRef, useState } from 'react';
import DropZone from '../DropZone';
import FrameCrop, { initialRect, type Rect } from '../FrameCrop';
import type { ToolProps } from '../ToolApp';
import { assertSize, decodeToBitmap } from '../../lib/decode';
import { encodeInRange } from '../../lib/imageClient';
import { backgroundCheck, cleanPaper, cropResize } from '../../lib/enhance';
import { downloadBlob, formatBytes } from '../../lib/files';
import { local } from '../../lib/storage';
import { DOC_LABEL, DOC_ORDER, EXAMS, byteWindow, examById, formatVerified, type DocKind, type DocSpec, type ExamPreset } from '../../lib/exam';

const CUSTOM = 'custom';

interface Loaded {
  file: File;
  bmp: ImageBitmap;
  url: string;
  w: number;
  h: number;
}

interface Output {
  blob: Blob;
  url: string;
  w: number;
  h: number;
  quality: number;
  padded: number;
  status: 'ok' | 'too-big';
  bg?: { light: boolean; neutral: boolean };
}

/** Browser-viewable preview of any decodable image (HEIC included), max 1600 px. */
async function previewUrl(bmp: ImageBitmap) {
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = new OffscreenCanvas(Math.round(bmp.width * k), Math.round(bmp.height * k));
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  return URL.createObjectURL(await c.convertToBlob({ type: 'image/jpeg', quality: 0.9 }));
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function Check({ ok, warn, label, detail }: { ok: boolean; warn?: boolean; label: string; detail: React.ReactNode }) {
  const tone = ok ? 'text-good' : warn ? 'text-warn' : 'text-bad';
  return (
    <li className="flex gap-3 py-2.5">
      <span className={`pop mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 text-[11px] font-bold ${tone} border-current`} aria-hidden="true">
        {ok ? '✓' : warn ? '!' : '✕'}
      </span>
      <span className="min-w-0 text-sm">
        <span className="font-medium">{label}</span>
        <span className="block text-muted">{detail}</span>
      </span>
      <span className="sr-only">{ok ? 'passes' : warn ? 'warning' : 'fails'}</span>
    </li>
  );
}

export default function ExamPhotoTool({ tool, initialFiles, preset }: ToolProps) {
  const [examId, setExamId] = useState<string>(() => (preset && examById(preset) ? preset : local.getRaw('exam') ?? EXAMS[0].id));
  const [kind, setKind] = useState<DocKind>('photo');
  const [custom, setCustom] = useState<DocSpec>(() => local.get('exam-custom', { w: 200, h: 230, dims: 'exact', minKb: 20, maxKb: 50, rule: '' }));
  const exam: ExamPreset | undefined = examById(examId);
  const kinds = exam ? DOC_ORDER.filter((k) => exam.docs[k]) : DOC_ORDER;
  const spec: DocSpec = exam ? exam.docs[kind] ?? exam.docs.photo! : custom;

  useEffect(() => {
    local.set('exam', examId);
    if (exam && !exam.docs[kind]) setKind('photo');
  }, [examId]);
  useEffect(() => local.set('exam-custom', custom), [custom]);

  // One picture per document kind, so switching Photo ↔ Signature keeps both.
  const [loaded, setLoaded] = useState<Partial<Record<DocKind, Loaded>>>({});
  const [rects, setRects] = useState<Partial<Record<DocKind, Rect>>>({});
  const [clean, setClean] = useState<Partial<Record<DocKind, boolean>>>({ signature: true, thumb: true, declaration: true });
  const [error, setError] = useState<string | null>(null);
  const [out, setOut] = useState<Output | null>(null);
  const [busy, setBusy] = useState(false);
  const cur = loaded[kind];
  const aspect = spec.w / spec.h;

  const load = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setError(null);
    try {
      const bmp = await decodeToBitmap(file);
      assertSize(bmp.width, bmp.height);
      const url = await previewUrl(bmp);
      setLoaded((l) => {
        const old = l[kind];
        if (old) {
          old.bmp.close();
          URL.revokeObjectURL(old.url);
        }
        return { ...l, [kind]: { file, bmp, url, w: bmp.width, h: bmp.height } };
      });
      setRects((r) => ({ ...r, [kind]: initialRect(bmp.width, bmp.height, aspect, kind === 'photo') }));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  useEffect(() => {
    if (initialFiles.length) load(initialFiles);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The frame must follow the spec's aspect ratio when the exam or document changes.
  useEffect(() => {
    if (!cur) return;
    const r = rects[kind];
    if (!r || Math.abs(r.w / r.h - aspect) > 0.001) setRects((rs) => ({ ...rs, [kind]: initialRect(cur.w, cur.h, aspect, kind === 'photo') }));
  }, [aspect, kind, cur]);

  const rect = rects[kind];
  const doClean = !!clean[kind];

  // Render → encode, debounced; a newer run supersedes an older one.
  const gen = useRef(0);
  useEffect(() => {
    if (!cur || !rect || Math.abs(rect.w / rect.h - aspect) > 0.001) {
      setOut(null);
      return;
    }
    const mine = ++gen.current;
    setBusy(true);
    const t = setTimeout(async () => {
      try {
        const img = await cropResize(cur.bmp, rect, spec.w, spec.h);
        if (doClean) cleanPaper(img);
        const bg = backgroundCheck(img);
        const { min, max } = byteWindow(spec.minKb, spec.maxKb);
        const r = await encodeInRange(img, min, max);
        if (mine !== gen.current) return;
        const blob = new Blob([r.buffer], { type: 'image/jpeg' });
        setOut((o) => {
          if (o) URL.revokeObjectURL(o.url);
          return { blob, url: URL.createObjectURL(blob), w: spec.w, h: spec.h, quality: r.quality, padded: r.padded, status: r.status, bg };
        });
      } catch (e) {
        if (mine === gen.current) setError((e as Error).message);
      } finally {
        if (mine === gen.current) setBusy(false);
      }
    }, 220);
    return () => clearTimeout(t);
  }, [cur, rect, spec.w, spec.h, spec.minKb, spec.maxKb, doClean]);

  const { min, max } = byteWindow(spec.minKb, spec.maxKb);
  const sizeOk = !!out && out.blob.size >= min && out.blob.size <= max;
  const label = exam ? exam.short : 'Custom';
  const fileName = `${slug(label)}-${kind}-${spec.w}x${spec.h}.jpg`;

  const examOptions = useMemo(() => EXAMS.map((e) => [e.id, e.name] as const), []);

  return (
    <div className="space-y-5">
      {/* 1 — what is this for? */}
      <div className="panel grid gap-4 p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end sm:p-5">
        <label className="block">
          <span className="label mb-2 block">Exam or form</span>
          <select value={examId} onChange={(e) => setExamId(e.target.value)} className="field text-base">
            {examOptions.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
            <option value={CUSTOM}>Custom size…</option>
          </select>
        </label>
        <div className="min-w-0">
          <p className="label mb-2">Document</p>
          {/* Chips, not a segmented bar: four labels must wrap on a 360 px phone. */}
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Document">
            {kinds.map((k) => (
              <button
                key={k}
                role="radio"
                aria-checked={kind === k}
                onClick={() => setKind(k)}
                className={`rounded-lg border px-3 py-2 text-sm transition-all active:scale-95 ${kind === k ? 'border-ink bg-ink text-paper' : 'border-line text-muted hover:border-ink/50 hover:text-ink'}`}
              >
                {k === 'thumb' ? 'Thumb' : DOC_LABEL[k]}
                {loaded[k] && kind !== k && <span className="ml-1 text-good">✓</span>}
              </button>
            ))}
          </div>
        </div>

        {exam ? (
          <div className="sm:col-span-2">
            <p className="text-sm">
              <span className="font-medium">
                {DOC_LABEL[kind]}: {spec.dims === 'free' ? 'any size' : `${spec.w}×${spec.h} px`}, {spec.minKb}–{spec.maxKb} KB, JPG.
              </span>{' '}
              <span className="text-muted">{spec.rule}</span>
            </p>
            <p className="mt-1.5 font-mono text-[11px] text-muted">
              Source:{' '}
              <a href={exam.source.url} target="_blank" rel="noopener noreferrer" className="underline decoration-line underline-offset-2 hover:text-ink">
                {exam.source.title}
              </a>{' '}
              · checked {formatVerified(exam.verified)}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2 sm:col-span-2 sm:grid-cols-4">
            {(
              [
                ['w', 'Width px'],
                ['h', 'Height px'],
                ['minKb', 'Min KB'],
                ['maxKb', 'Max KB'],
              ] as const
            ).map(([k, l]) => (
              <label key={k}>
                <span className="label mb-1 block">{l}</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={k === 'minKb' ? 0 : 1}
                  className="field font-mono"
                  value={custom[k] || ''}
                  onChange={(e) => {
                    const v = Math.max(0, Math.min(k === 'w' || k === 'h' ? 4000 : 5000, Math.round(+e.target.value || 0)));
                    setCustom((c) => ({ ...c, [k]: v }));
                  }}
                />
              </label>
            ))}
            {(custom.w < 16 || custom.h < 16 || custom.maxKb <= custom.minKb) && (
              <p className="col-span-full text-sm text-bad">Width and height need to be at least 16 px, and max KB must be above min KB.</p>
            )}
          </div>
        )}
      </div>

      {/* 2 — the picture */}
      {!cur ? (
        <DropZone accept={tool.accepts} multiple={false} onFiles={load} />
      ) : custom.w < 16 || custom.h < 16 || custom.maxKb <= custom.minKb ? null : (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="panel p-3 sm:p-4">
            {rect && <FrameCrop src={cur.url} imgW={cur.w} imgH={cur.h} aspect={aspect} rect={rect} onChange={(r) => setRects((rs) => ({ ...rs, [kind]: r }))} faceGuide={kind === 'photo'} />}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={doClean} onChange={(e) => setClean((c) => ({ ...c, [kind]: e.target.checked }))} className="accent-[var(--color-accent)]" />
                Whiten paper, darken ink
              </label>
              <DropZone accept={tool.accepts} multiple={false} onFiles={load} compact />
            </div>
          </div>

          <aside className="panel h-fit p-4 sm:p-5">
            <p className="label">Result</p>
            <div className="mt-3 flex items-end gap-4">
              <div className="grid min-h-24 place-items-center rounded-md bg-[repeating-conic-gradient(var(--color-line)_0_25%,transparent_0_50%)] bg-[length:12px_12px] p-2">
                {out ? (
                  <img src={out.url} alt={`${DOC_LABEL[kind]} preview`} width={Math.min(out.w, 260)} style={{ aspectRatio: `${out.w}/${out.h}` }} className={`border border-line ${busy ? 'opacity-60' : ''} transition-opacity`} />
                ) : (
                  <div className="h-24 w-20 animate-pulse rounded bg-line/60" />
                )}
              </div>
            </div>

            <ul className="mt-3 divide-y divide-line border-y border-line" aria-live="polite">
              <Check ok label={`${spec.w}×${spec.h} pixels`} detail={exam && spec.dims === 'free' ? 'The exam fixes only the file size; this is the passport ratio.' : 'Exactly the size the form asks for.'} />
              <Check
                ok={sizeOk}
                label={out ? `${formatBytes(out.blob.size)} (${(out.blob.size / 1024).toFixed(1)} KB)` : 'File size'}
                detail={
                  !out
                    ? 'Working…'
                    : out.status === 'too-big'
                      ? `Over ${spec.maxKb} KB even at lowest quality. Try a smaller pixel size.`
                      : `Within ${spec.minKb}–${spec.maxKb} KB.${out.padded ? ` Padded with ${formatBytes(out.padded)} of blank data to reach the minimum; the picture is unchanged.` : ''}`
                }
              />
              <Check ok label="JPG format" detail="Accepted by every exam portal." />
              {out?.bg && kind === 'photo' && (
                <Check
                  ok={out.bg.light && out.bg.neutral}
                  warn
                  label={out.bg.light && out.bg.neutral ? 'Light background' : 'Background looks dark or coloured'}
                  detail={
                    out.bg.light && out.bg.neutral ? (
                      'Plain and light, as forms ask.'
                    ) : (
                      <>
                        Forms ask for a light, preferably white background. Retake against a white wall, or{' '}
                        <a href="/remove-background" className="underline underline-offset-2 hover:text-ink">
                          make it white
                        </a>{' '}
                        first.
                      </>
                    )
                  }
                />
              )}
              {out?.bg && kind !== 'photo' && (
                <Check
                  ok={out.bg.light}
                  warn
                  label={out.bg.light ? 'White paper' : 'Paper looks grey'}
                  detail={out.bg.light ? 'Ink stands out clearly.' : 'Turn on “Whiten paper”, or rescan in better light.'}
                />
              )}
            </ul>

            <button className="btn btn-primary mt-4 w-full py-3 text-base" disabled={!out || busy || !sizeOk} onClick={() => out && downloadBlob(out.blob, fileName)}>
              {busy ? 'Working…' : `Download ${DOC_LABEL[kind].toLowerCase()}`}
            </button>
            {kinds.length > 1 && (
              <p className="mt-3 text-center text-sm text-muted">
                Next:{' '}
                {kinds
                  .filter((k) => k !== kind)
                  .map((k, i) => (
                    <span key={k}>
                      {i > 0 && ' · '}
                      <button className="underline decoration-line underline-offset-4 hover:text-ink" onClick={() => setKind(k)}>
                        {DOC_LABEL[k].toLowerCase()}
                        {loaded[k] ? ' ✓' : ''}
                      </button>
                    </span>
                  ))}
              </p>
            )}
          </aside>
        </div>
      )}

      {error && <p className="pop text-sm text-bad">{error}</p>}

      {exam && exam.notes.length > 0 && (
        <details className="panel group p-4 text-sm">
          <summary className="flex cursor-pointer list-none items-center justify-between font-medium">
            {exam.name}: things the notification also says
            <span className="font-mono text-muted transition-transform group-open:rotate-45">+</span>
          </summary>
          <ul className="mt-3 list-disc space-y-1.5 pl-5 text-muted">
            {exam.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
