import { useEffect, useRef, useState } from 'react';
import DropZone from '../DropZone';
import { Segmented } from '../controls';
import type { ToolProps } from '../ToolApp';
import { loadForEdit, loadPdfLib, pdfBlob } from '../../lib/pdf';
import { closePdf, openPdf, pageSize, renderPage } from '../../lib/pdfRender';
import { compressToSize, encodeImage } from '../../lib/imageClient';
import { baseName, downloadBlob, formatBytes } from '../../lib/files';

type Mode = 'lossless' | 'images';
type Colour = 'colour' | 'grey';

// Bytes a page costs in the PDF besides its JPEG (page object, xref, content stream).
const PAGE_OVERHEAD = 700;
const DOC_OVERHEAD = 1500;

const LEVELS = [
  { dpi: 72, quality: 50, word: 'Tiny' },
  { dpi: 110, quality: 65, word: 'Small' },
  { dpi: 150, quality: 75, word: 'Balanced' },
  { dpi: 200, quality: 85, word: 'Sharp' },
];

function toGrey(img: ImageData) {
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    d[i] = d[i + 1] = d[i + 2] = y;
  }
}

interface Result {
  blob: Blob;
  note: string;
  /** Some pages couldn't reach their share of the size limit. */
  over?: boolean;
}

export default function PdfCompressTool({ tool, initialFiles }: ToolProps) {
  const [file, setFile] = useState<File | null>(null);
  const [count, setCount] = useState(0);
  const [mode, setMode] = useState<Mode>('images');
  const [level, setLevel] = useState(1);
  const [colour, setColour] = useState<Colour>('colour');
  const [limit, setLimit] = useState(false);
  const [limitKb, setLimitKb] = useState(200);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const run = useRef(0);

  const load = async (files: File[]) => {
    const f = files[0];
    run.current++;
    setFile(f);
    setCount(0);
    setResult(null);
    setError(null);
    try {
      const doc = await openPdf(f);
      setCount(doc.numPages);
      closePdf(doc);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  useEffect(() => {
    if (initialFiles.length) load(initialFiles);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Re-save with compressed object streams. Text, links and forms stay as they are. */
  const lossless = async (f: File): Promise<Result> => {
    const doc = await loadForEdit(f);
    const blob = pdfBlob(await doc.save({ useObjectStreams: true }));
    return { blob, note: 'Text, links and quality unchanged' };
  };

  /** Re-draw every page as a JPEG. One page in memory at a time. */
  const rasterise = async (f: File, mine: number): Promise<Result | null> => {
    const { PDFDocument } = await loadPdfLib();
    const src = await openPdf(f);
    const out = await PDFDocument.create();
    // With a size limit, start sharp and let compressToSize trade quality, then pixels, for bytes.
    const { dpi, quality } = limit ? { dpi: 150, quality: 0 } : LEVELS[level];
    let left = limitKb * 1000 - DOC_OVERHEAD;
    let over = false;
    try {
      for (let n = 1; n <= src.numPages; n++) {
        if (mine !== run.current) return null;
        setBusy(`Page ${n} of ${src.numPages}…`);
        const size = await pageSize(src, n);
        const c = await renderPage(src, n, { dpi });
        const img = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
        c.width = c.height = 0;
        if (colour === 'grey') toGrey(img);
        let jpg: ArrayBuffer;
        if (limit) {
          // Pages share what's left of the limit, so a blank page saves room for a busy one.
          const budget = Math.max(4000, Math.floor(left / (src.numPages - n + 1)) - PAGE_OVERHEAD);
          const r = await compressToSize(img, 'jpeg', budget);
          jpg = r.buffer;
          if (!r.hitTarget) over = true;
          left -= jpg.byteLength + PAGE_OVERHEAD;
        } else {
          jpg = await encodeImage(img, 'jpeg', quality);
        }
        const embedded = await out.embedJpg(jpg);
        const page = out.addPage([size.w, size.h]);
        page.drawImage(embedded, { x: 0, y: 0, width: size.w, height: size.h });
      }
    } finally {
      closePdf(src);
    }
    setBusy('Saving…');
    const blob = pdfBlob(await out.save({ useObjectStreams: true }));
    return {
      blob,
      over: over || (limit && blob.size > limitKb * 1000),
      note: limit ? `Pages are now images, fitted under ${limitKb} KB` : `Pages are now ${dpi} dpi images`,
    };
  };

  const go = async () => {
    if (!file) return;
    const mine = ++run.current;
    setError(null);
    setResult(null);
    setBusy('Starting…');
    try {
      const r = mode === 'lossless' ? await lossless(file) : await rasterise(file, mine);
      if (r && mine === run.current) setResult(r);
    } catch (e) {
      if (mine === run.current) setError((e as Error).message);
    } finally {
      if (mine === run.current) setBusy(null);
    }
  };

  // Settings changed → the shown result is stale.
  useEffect(() => setResult(null), [mode, level, colour, limit, limitKb]);

  const smaller = result && file && result.blob.size < file.size;

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
      <div className="space-y-4">
        <DropZone accept={tool.accepts} multiple={false} onFiles={load} compact={!!file} />
        {file && (
          <div className="panel p-4">
            <p className="truncate font-medium">{file.name}</p>
            <p className="font-mono text-xs text-muted">
              {count ? `${count} page${count > 1 ? 's' : ''} · ` : ''}
              {formatBytes(file.size)}
            </p>
            {result && (
              <div className="pop mt-4 border-t border-line pt-4">
                <p className="text-2xl font-semibold tracking-tight">
                  {formatBytes(file.size)} → <span className={smaller ? 'text-good' : 'text-bad'}>{formatBytes(result.blob.size)}</span>
                  {smaller && <span className="ml-2 text-base font-normal text-good">−{Math.round((1 - result.blob.size / file.size) * 100)}%</span>}
                </p>
                <p className="mt-1 text-sm text-muted">{result.note}.</p>
                {result.over && <p className="mt-2 text-sm text-warn">Couldn't get all the way under {limitKb} KB without making pages unreadable. Try grey, or split the PDF into parts.</p>}
                {!smaller && (
                  <p className="mt-2 text-sm text-warn">
                    {mode === 'lossless' ? 'This PDF is already compact. Try “Make smaller” to turn pages into lighter images.' : 'Your original is already smaller — keep it, or pick a lower level.'}
                  </p>
                )}
                <button className="btn btn-primary mt-4" onClick={() => downloadBlob(result.blob, `${baseName(file.name)}-compressed.pdf`)}>
                  Download PDF
                </button>
              </div>
            )}
          </div>
        )}
        {error && <p className="pop text-sm text-bad">{error}</p>}
      </div>
      <aside className="panel h-fit space-y-5 p-5">
        <Segmented
          label="How"
          value={mode}
          onChange={setMode}
          options={[
            ['images', 'Make smaller'],
            ['lossless', 'Keep text'],
          ]}
        />
        {mode === 'lossless' ? (
          <p className="text-xs text-muted">Repacks the file without touching content — text stays selectable. Usually a small saving; scanned PDFs barely change.</p>
        ) : (
          <>
            <p className="text-xs text-muted">Each page is redrawn as a compressed image — big savings, especially for scans. Text will no longer be selectable or searchable.</p>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={limit} onChange={(e) => setLimit(e.target.checked)} className="accent-[var(--color-accent)]" />
              Fit under a size limit
            </label>
            {limit ? (
              <label className="flex items-center gap-2">
                <input type="number" inputMode="numeric" min={20} className="field w-28 font-mono" value={limitKb || ''} onChange={(e) => setLimitKb(Math.max(0, Math.round(+e.target.value || 0)))} aria-label="Size limit in KB" />
                <span className="text-sm text-muted">KB</span>
              </label>
            ) : (
              <Segmented
                label="Level"
                value={String(level)}
                onChange={(v) => setLevel(+v)}
                options={LEVELS.map((l, i) => [String(i), l.word] as [string, string])}
              />
            )}
            <Segmented
              label="Colour"
              value={colour}
              onChange={setColour}
              options={[
                ['colour', 'Colour'],
                ['grey', 'Grey'],
              ]}
            />
          </>
        )}
        <button className="btn btn-primary w-full py-3 text-base" disabled={!!busy || !count || (mode === 'images' && limit && limitKb < 20)} onClick={go}>
          {busy ?? (count ? 'Compress PDF' : 'Add a PDF')}
        </button>
      </aside>
    </div>
  );
}
