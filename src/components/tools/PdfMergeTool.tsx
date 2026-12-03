import { useEffect, useRef, useState } from 'react';
import DropZone from '../DropZone';
import SortList from '../SortList';
import type { ToolProps } from '../ToolApp';
import { addImagePage, loadForEdit, loadPdfLib, pdfBlob } from '../../lib/pdf';
import { closePdf, openPdf, thumbnail } from '../../lib/pdfRender';
import { baseName, downloadBlob, formatBytes } from '../../lib/files';

interface Item {
  id: string;
  file: File;
  isPdf: boolean;
  pages?: number;
  thumb?: string;
  error?: string;
}

let seq = 0;

/** Pages, then thumbnail, read in the background as files arrive. */
async function inspect(file: File): Promise<Partial<Item>> {
  if (file.type !== 'application/pdf') return { pages: 1, thumb: URL.createObjectURL(file) };
  const doc = await openPdf(file);
  try {
    return { pages: doc.numPages, thumb: await thumbnail(doc, 1, 120) };
  } finally {
    await closePdf(doc);
  }
}

export default function PdfMergeTool({ tool, initialFiles }: ToolProps) {
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const urls = useRef(new Set<string>());

  const add = (files: File[]) => {
    const fresh = files.map((file) => ({ id: `m${++seq}`, file, isPdf: file.type === 'application/pdf' }));
    setItems((xs) => [...xs, ...fresh]);
    setResult(null);
    for (const it of fresh) {
      inspect(it.file).then(
        (info) => {
          if (info.thumb) urls.current.add(info.thumb);
          setItems((xs) => xs.map((x) => (x.id === it.id ? { ...x, ...info } : x)));
        },
        (e) => setItems((xs) => xs.map((x) => (x.id === it.id ? { ...x, error: (e as Error).message } : x))),
      );
    }
  };

  useEffect(() => {
    if (initialFiles.length) add(initialFiles);
    const set = urls.current;
    return () => set.forEach((u) => URL.revokeObjectURL(u));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const usable = items.filter((x) => !x.error);
  const totalPages = usable.reduce((s, x) => s + (x.pages ?? 0), 0);

  const merge = async () => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const { PDFDocument } = await loadPdfLib();
      const out = await PDFDocument.create();
      for (const it of usable) {
        if (it.isPdf) {
          const src = await loadForEdit(it.file).catch((e) => {
            throw new Error(`${it.file.name}: ${(e as Error).message}`);
          });
          const pages = await out.copyPages(src, src.getPageIndices());
          pages.forEach((p) => out.addPage(p));
        } else {
          await addImagePage(out, it.file, { paper: 'fit', orient: 'auto', margin: 0 });
        }
      }
      const blob = pdfBlob(await out.save());
      downloadBlob(blob, `${baseName(usable[0].file.name)}-merged.pdf`);
      setResult(`${out.getPageCount()}-page PDF · ${formatBytes(blob.size)}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
      <div className="space-y-4">
        <DropZone accept={tool.accepts} multiple onFiles={add} compact={items.length > 0} />
        {items.length > 0 && (
          <SortList
            items={items}
            onChange={(xs) => (setItems(xs), setResult(null))}
            label={(x) => x.file.name}
            render={(x) => (
              <div className="flex items-center gap-3">
                <div className="grid h-14 w-11 shrink-0 place-items-center overflow-hidden rounded border border-line bg-paper">
                  {x.thumb ? <img src={x.thumb} alt="" className="h-full w-full object-contain" /> : <span className="font-mono text-[10px] text-muted">…</span>}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{x.file.name}</p>
                  <p className={`font-mono text-xs ${x.error ? 'text-bad' : 'text-muted'}`}>
                    {x.error ?? `${x.pages ? `${x.pages} page${x.pages > 1 ? 's' : ''}` : 'reading…'} · ${formatBytes(x.file.size)}${x.isPdf ? '' : ' · image'}`}
                  </p>
                </div>
              </div>
            )}
          />
        )}
      </div>
      <aside className="panel h-fit space-y-4 p-5">
        <p className="text-sm text-muted">Files are joined top to bottom. Drag rows or use the arrows to change the order. Images become pages of their own.</p>
        <button className="btn btn-primary w-full py-3 text-base" disabled={busy || usable.length < 1 || usable.some((x) => !x.pages)} onClick={merge}>
          {busy ? 'Merging…' : usable.length ? `Merge ${usable.length} file${usable.length > 1 ? 's' : ''} (${totalPages} pages)` : 'Add PDFs to merge'}
        </button>
        {usable.length === 1 && <p className="text-xs text-muted">Add at least one more file to merge.</p>}
        {result && <p className="pop text-sm text-good">✓ Downloaded · {result}</p>}
        {error && <p className="pop text-sm text-bad">{error}</p>}
      </aside>
    </div>
  );
}
