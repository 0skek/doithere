import { useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import DropZone from '../DropZone';
import type { ToolProps } from '../ToolApp';
import { closePdf, openPdf } from '../../lib/pdfRender';
import { baseName, downloadBlob, formatBytes } from '../../lib/files';

interface Item {
  str: string;
  hasEOL?: boolean;
  transform?: number[];
}

/** One page's text, line breaks rebuilt from pdf.js end-of-line flags and baseline jumps. */
async function pageText(doc: PDFDocumentProxy, n: number) {
  const page = await doc.getPage(n);
  const content = await page.getTextContent();
  let out = '';
  let lastY: number | null = null;
  for (const it of content.items as Item[]) {
    if (!('str' in it)) continue;
    const y = it.transform?.[5] ?? null;
    if (lastY !== null && y !== null && Math.abs(y - lastY) > 2 && it.str && !out.endsWith('\n')) out += '\n';
    out += it.str;
    if (it.hasEOL) out += '\n';
    if (it.str) lastY = y;
  }
  page.cleanup();
  return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export default function PdfToTextTool({ tool, initialFiles }: ToolProps) {
  const [file, setFile] = useState<File | null>(null);
  const [pages, setPages] = useState<string[]>([]);
  const [progress, setProgress] = useState<{ n: number; of: number } | null>(null);
  const [markers, setMarkers] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const run = useRef(0);

  const load = async (files: File[]) => {
    const f = files[0];
    const mine = ++run.current;
    setFile(f);
    setPages([]);
    setError(null);
    let doc: PDFDocumentProxy | null = null;
    try {
      doc = await openPdf(f);
      const out: string[] = [];
      for (let n = 1; n <= doc.numPages; n++) {
        if (mine !== run.current) return;
        setProgress({ n, of: doc.numPages });
        out.push(await pageText(doc, n));
      }
      if (mine === run.current) setPages(out);
    } catch (e) {
      if (mine === run.current) setError((e as Error).message);
    } finally {
      closePdf(doc);
      if (mine === run.current) setProgress(null);
    }
  };

  useEffect(() => {
    if (initialFiles.length) load(initialFiles);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const text = useMemo(
    () =>
      !pages.some(Boolean) ? '' : markers && pages.length > 1 ? pages.map((t, i) => `--- Page ${i + 1} ---\n${t}`).join('\n\n') : pages.join('\n\n'),
    [pages, markers],
  );
  const words = useMemo(() => pages.join(' ').split(/\s+/).filter(Boolean).length, [pages]);
  const blank = pages.map((t, i) => (t ? 0 : i + 1)).filter(Boolean);
  const allBlank = pages.length > 0 && blank.length === pages.length;

  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="space-y-4">
        <DropZone accept={tool.accepts} multiple={false} onFiles={load} compact={!!file} />
        {file && (
          <div className="panel p-4">
            <div className="flex items-baseline justify-between gap-3">
              <p className="min-w-0 truncate font-medium">{file.name}</p>
              <p className="shrink-0 font-mono text-xs tabular-nums text-muted">
                {progress ? `reading page ${progress.n} of ${progress.of}…` : pages.length ? `${pages.length} page${pages.length > 1 ? 's' : ''} · ${formatBytes(file.size)}` : ''}
              </p>
            </div>
            {progress && (
              <div className="mt-3 h-1 overflow-hidden rounded bg-line/50">
                <div className="h-full bg-accent transition-[width] duration-200" style={{ width: `${(progress.n / progress.of) * 100}%` }} />
              </div>
            )}
            {pages.length > 0 &&
              (allBlank ? (
                <div className="pop mt-4 rounded-lg border border-warn/40 p-4 text-sm">
                  <p className="font-medium text-warn">This PDF has no text to pull out.</p>
                  <p className="mt-1 text-muted [text-wrap:pretty]">
                    Its pages are pictures, usually from a scanner or a phone camera. Getting text from pictures needs OCR, which isn’t available here yet.
                  </p>
                </div>
              ) : (
                <textarea
                  readOnly
                  value={text}
                  aria-label="Text from the PDF"
                  className="field fade-in mt-4 h-[60vh] min-h-72 resize-y font-mono text-[13px] leading-relaxed"
                  spellCheck={false}
                />
              ))}
          </div>
        )}
        {error && <p className="pop text-sm text-bad">{error}</p>}
      </div>
      <aside className="panel h-fit space-y-5 p-5">
        <dl className="grid grid-cols-3 gap-2 text-center">
          {[
            ['Pages', pages.length],
            ['Words', words],
            ['Characters', text.length],
          ].map(([k, v]) => (
            <div key={k} className="rounded-lg border border-line px-1 py-2">
              <dt className="label text-[10px]">{k}</dt>
              <dd className="mt-0.5 font-mono text-sm tabular-nums">{pages.length ? Number(v).toLocaleString('en-IN') : '—'}</dd>
            </div>
          ))}
        </dl>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-[var(--color-accent)]" checked={markers} onChange={(e) => setMarkers(e.target.checked)} />
          Mark where each page starts
        </label>
        <div className="grid gap-2">
          <button className="btn btn-primary py-3 text-base" disabled={!text} onClick={() => downloadBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), `${baseName(file!.name)}.txt`)}>
            Download .txt
          </button>
          <button className={`btn py-2.5 ${copied ? 'border-good text-good' : ''}`} disabled={!text} onClick={copy}>
            {copied ? <span className="pop">✓ Copied</span> : 'Copy all text'}
          </button>
        </div>
        {blank.length > 0 && !allBlank && (
          <p className="text-xs text-warn">
            {blank.length === 1 ? `Page ${blank[0]} has` : `Pages ${blank.slice(0, 8).join(', ')}${blank.length > 8 ? '…' : ''} have`} no text layer (scanned), so {blank.length === 1 ? 'it is' : 'they are'} empty here.
          </p>
        )}
        <p className="text-xs text-muted">Text comes out in reading order as the PDF stores it. Tables and columns may need tidying.</p>
      </aside>
    </div>
  );
}
