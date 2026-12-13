import { useCallback, useEffect, useRef, useState } from 'react';
import type { PDFDocument, PDFFont, PDFPage } from 'pdf-lib';
import { loadForEdit, loadPdfLib, pdfBlob } from '../lib/pdf';
import { closePdf, openPdf, thumbnail } from '../lib/pdfRender';
import { flattenPdf } from '../lib/pdfStamp';
import { baseName, downloadBlob, formatBytes } from '../lib/files';

type PdfLib = typeof import('pdf-lib');

export interface StampCtx {
  lib: PdfLib;
  page: PDFPage;
  fonts: { regular: PDFFont; bold: PDFFont };
  /** 0-based index of the page in the original file. */
  index: number;
  count: number;
}

async function fontsFor(lib: PdfLib, doc: PDFDocument) {
  const [regular, bold] = await Promise.all([doc.embedFont(lib.StandardFonts.Helvetica), doc.embedFont(lib.StandardFonts.HelveticaBold)]);
  return { regular, bold };
}

/**
 * Shared engine for tools that draw on every page of one PDF.
 * The preview copies just the page on screen into a scratch PDF, stamps it
 * and renders that with pdf.js, so it shows the real output and stays quick
 * on a 300-page file. The download stamps a fresh copy of the whole file.
 */
export function usePdfStamp<S>({
  initialFiles,
  settings,
  stamp,
  firstStamped,
  suffix,
}: {
  initialFiles: File[];
  settings: S;
  stamp: (ctx: StampCtx, s: S) => void;
  /** Which page (0-based) to preview first, e.g. the first one that gets a number. */
  firstStamped: (count: number, s: S) => number;
  suffix: string;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [count, setCount] = useState(0);
  const [pick, setPick] = useState<number | null>(null);
  const [preview, setPreview] = useState<{ url: string; w: number; h: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const src = useRef<PDFDocument | null>(null);
  const seq = useRef(0);
  const stampRef = useRef(stamp);
  stampRef.current = stamp;

  const load = useCallback(async (files: File[]) => {
    const f = files[0];
    seq.current++;
    src.current = null;
    setFile(f);
    setCount(0);
    setPick(null);
    setPreview(null);
    setError(null);
    setResult(null);
    try {
      const doc = await loadForEdit(f);
      src.current = doc;
      setCount(doc.getPageCount());
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    if (initialFiles.length) load(initialFiles);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const index = count ? Math.min(count - 1, Math.max(0, pick ?? firstStamped(count, settings))) : 0;
  const key = JSON.stringify(settings);

  useEffect(() => {
    if (!count || !src.current) return;
    const mine = ++seq.current;
    const t = setTimeout(async () => {
      try {
        const lib = await loadPdfLib();
        const scratch = await lib.PDFDocument.create();
        const [page] = await scratch.copyPages(src.current!, [index]);
        scratch.addPage(page);
        stampRef.current({ lib, page, fonts: await fontsFor(lib, scratch), index, count }, settings);
        const doc = await openPdf((await scratch.save()).buffer as ArrayBuffer);
        const url = await thumbnail(doc, 1, 1100);
        const vp = (await doc.getPage(1)).getViewport({ scale: 1 });
        closePdf(doc);
        if (mine !== seq.current) return URL.revokeObjectURL(url);
        setPreview((old) => {
          if (old) URL.revokeObjectURL(old.url);
          return { url, w: vp.width, h: vp.height };
        });
      } catch (e) {
        if (mine === seq.current) setError((e as Error).message);
      }
    }, 180);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count, index, key]);

  useEffect(() => setResult(null), [key]);

  const download = async (flatten: boolean) => {
    if (!file) return;
    setBusy('Stamping pages…');
    setError(null);
    setResult(null);
    try {
      const lib = await loadPdfLib();
      const doc = await loadForEdit(file);
      const fonts = await fontsFor(lib, doc);
      const pages = doc.getPages();
      pages.forEach((page, i) => stampRef.current({ lib, page, fonts, index: i, count: pages.length }, settings));
      let bytes = await doc.save({ useObjectStreams: true });
      if (flatten) bytes = await flattenPdf(bytes, 150, (n, of) => setBusy(`Flattening page ${n} of ${of}…`));
      const blob = pdfBlob(bytes);
      downloadBlob(blob, `${baseName(file.name)}-${suffix}.pdf`);
      setResult(`${pages.length} page${pages.length > 1 ? 's' : ''} · ${formatBytes(blob.size)}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return { file, count, load, index, setIndex: setPick, preview, error, busy, result, download };
}

/** The stamped page as it will come out, with page flipping and an optional close-up. */
export function StampPreview({
  file,
  count,
  index,
  setIndex,
  preview,
  error,
  focus,
}: {
  file: File;
  count: number;
  index: number;
  setIndex: (i: number) => void;
  preview: { url: string; w: number; h: number } | null;
  error: string | null;
  /** Point of interest (0-1 across, 0-1 down) to show magnified. */
  focus?: { x: number; y: number };
}) {
  return (
    <div className="panel p-4">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{file.name}</p>
          <p className="font-mono text-xs text-muted">{count ? `${count} page${count > 1 ? 's' : ''} · ${formatBytes(file.size)}` : error ? '' : 'reading…'}</p>
        </div>
        {count > 1 && (
          <div className="flex items-center gap-1" role="group" aria-label="Preview page">
            <button className="btn h-9 w-9 p-0" aria-label="Previous page" disabled={index === 0} onClick={() => setIndex(index - 1)}>
              ‹
            </button>
            <span className="min-w-[5.5rem] text-center font-mono text-xs tabular-nums text-muted" aria-live="polite">
              page {index + 1} / {count}
            </span>
            <button className="btn h-9 w-9 p-0" aria-label="Next page" disabled={index >= count - 1} onClick={() => setIndex(index + 1)}>
              ›
            </button>
          </div>
        )}
      </div>
      {count > 0 && (
        <div className={`mt-4 grid items-start gap-4 ${focus ? 'sm:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)]' : ''}`}>
          <div className="grid place-items-center rounded-xl bg-line/40 p-3">
            {preview ? (
              <img
                src={preview.url}
                width={preview.w}
                height={preview.h}
                alt={`Preview of page ${index + 1} with your changes`}
                className="fade-in h-auto max-h-[62vh] w-auto max-w-full border border-line bg-white shadow-sm"
              />
            ) : (
              <div className="aspect-[1/1.414] w-full max-w-[22rem] animate-pulse rounded bg-line/60" />
            )}
          </div>
          {focus && preview && (
            <div>
              <p className="label mb-2">Close-up</p>
              <div
                aria-hidden="true"
                className="aspect-[4/3] w-full rounded-xl border border-line bg-white bg-no-repeat"
                style={{ backgroundImage: `url(${preview.url})`, backgroundSize: '320%', backgroundPosition: `${focus.x * 100}% ${focus.y * 100}%` }}
              />
              <p className="mt-2 text-xs text-muted">This is the real output, drawn the way PDF readers draw it.</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
