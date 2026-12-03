import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import DropZone from '../DropZone';
import { move } from '../SortList';
import type { ToolProps } from '../ToolApp';
import { loadForEdit, loadPdfLib, pdfBlob } from '../../lib/pdf';
import { closePdf, openPdf, thumbnail } from '../../lib/pdfRender';
import { baseName, downloadBlob, formatBytes } from '../../lib/files';

interface PageItem {
  /** 0-based index in the source PDF. */
  src: number;
  /** Extra rotation chosen here, degrees. */
  rot: number;
}

export default function PdfOrganizeTool({ tool, initialFiles }: ToolProps) {
  const [file, setFile] = useState<File | null>(null);
  const [pages, setPages] = useState<PageItem[]>([]);
  const [thumbs, setThumbs] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  const run = useRef(0);

  const load = async (files: File[]) => {
    const f = files[0];
    const mine = ++run.current;
    setFile(f);
    setPages([]);
    setThumbs((old) => (old.forEach((u) => u && URL.revokeObjectURL(u)), []));
    setError(null);
    setResult(null);
    let doc: PDFDocumentProxy | null = null;
    try {
      doc = await openPdf(f);
      if (mine !== run.current) return;
      setTotal(doc.numPages);
      setPages(Array.from({ length: doc.numPages }, (_, i) => ({ src: i, rot: 0 })));
      // Thumbnails one at a time: a 300-page PDF must not render 300 canvases at once.
      for (let i = 1; i <= doc.numPages; i++) {
        const url = await thumbnail(doc, i, 200);
        if (mine !== run.current) return URL.revokeObjectURL(url);
        setThumbs((t) => {
          const next = t.slice();
          next[i - 1] = url;
          return next;
        });
      }
    } catch (e) {
      if (mine === run.current) setError((e as Error).message);
    } finally {
      closePdf(doc);
    }
  };

  useEffect(() => {
    if (initialFiles.length) load(initialFiles);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const edit = (next: PageItem[]) => {
    setPages(next);
    setResult(null);
  };

  const save = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const { PDFDocument, degrees } = await loadPdfLib();
      const src = await loadForEdit(file);
      const out = await PDFDocument.create();
      const copied = await out.copyPages(
        src,
        pages.map((p) => p.src),
      );
      copied.forEach((pg, i) => {
        const rot = pages[i].rot;
        if (rot) pg.setRotation(degrees((pg.getRotation().angle + rot) % 360));
        out.addPage(pg);
      });
      const blob = pdfBlob(await out.save());
      downloadBlob(blob, `${baseName(file.name)}-organized.pdf`);
      setResult(`${pages.length}-page PDF · ${formatBytes(blob.size)}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const changed = pages.length !== total || pages.some((p, i) => p.src !== i || p.rot);

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
      <div className="space-y-4">
        <DropZone accept={tool.accepts} multiple={false} onFiles={load} compact={!!file} />
        {error && <p className="pop text-sm text-bad">{error}</p>}
        {pages.length > 0 && (
          <ol className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
            {pages.map((p, i) => (
              <li
                key={`${p.src}`}
                draggable
                onDragStart={(e) => (setDragging(i), e.dataTransfer.setData('text/x-dih-row', String(i)))}
                onDragOver={(e) => dragging !== null && e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragging !== null) edit(move(pages, dragging, i));
                  setDragging(null);
                }}
                onDragEnd={() => setDragging(null)}
                className={`panel group flex flex-col p-2 transition-opacity pointer-fine:cursor-grab ${dragging === i ? 'opacity-40' : ''}`}
              >
                <div className="grid aspect-[3/4] place-items-center overflow-hidden rounded bg-paper">
                  {thumbs[p.src] ? (
                    <img src={thumbs[p.src]} alt={`Page ${p.src + 1}`} className="max-h-full max-w-full shadow-sm transition-transform duration-300" style={{ transform: `rotate(${p.rot}deg) scale(${p.rot % 180 ? 0.74 : 1})` }} />
                  ) : (
                    <span className="h-3/4 w-2/3 animate-pulse rounded bg-line/50" />
                  )}
                </div>
                <div className="mt-2 flex items-center justify-between gap-1">
                  <span className="font-mono text-xs text-muted">
                    {i + 1}
                    {p.src !== i && <span className="text-accent"> (was {p.src + 1})</span>}
                  </span>
                  <span className="flex gap-0.5">
                    <button className="btn px-1.5 py-0.5 text-xs" disabled={i === 0} onClick={() => edit(move(pages, i, i - 1))} aria-label={`Move page ${i + 1} earlier`}>
                      ←
                    </button>
                    <button className="btn px-1.5 py-0.5 text-xs" disabled={i === pages.length - 1} onClick={() => edit(move(pages, i, i + 1))} aria-label={`Move page ${i + 1} later`}>
                      →
                    </button>
                    <button className="btn px-1.5 py-0.5 text-xs" onClick={() => edit(pages.map((x, k) => (k === i ? { ...x, rot: (x.rot + 90) % 360 } : x)))} aria-label={`Rotate page ${i + 1}`}>
                      ⟳
                    </button>
                    <button className="btn px-1.5 py-0.5 text-xs hover:text-bad" disabled={pages.length === 1} onClick={() => edit(pages.filter((_, k) => k !== i))} aria-label={`Delete page ${i + 1}`}>
                      ×
                    </button>
                  </span>
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
      <aside className="panel h-fit space-y-4 p-5">
        <p className="text-sm text-muted">Drag pages (or use the arrows) to reorder. ⟳ turns a page a quarter turn, × removes it. Text and quality are untouched.</p>
        {pages.length > 0 && (
          <div className="flex flex-wrap gap-2">
            <button className="btn text-sm" onClick={() => edit(pages.map((x) => ({ ...x, rot: (x.rot + 90) % 360 })))}>
              Rotate all
            </button>
            <button className="btn text-sm" onClick={() => edit(pages.slice().reverse())}>
              Reverse order
            </button>
            <button className="btn text-sm" disabled={!changed} onClick={() => edit(Array.from({ length: total }, (_, i) => ({ src: i, rot: 0 })))}>
              Reset
            </button>
          </div>
        )}
        <button className="btn btn-primary w-full py-3 text-base" disabled={busy || !pages.length} onClick={save}>
          {busy ? 'Saving…' : pages.length ? `Download PDF (${pages.length} page${pages.length > 1 ? 's' : ''})` : 'Add a PDF'}
        </button>
        {result && <p className="pop text-sm text-good">✓ Downloaded · {result}</p>}
      </aside>
    </div>
  );
}
