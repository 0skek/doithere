import { useEffect, useRef, useState } from 'react';
import DropZone from '../DropZone';
import { Segmented, Slider, qualityWord } from '../controls';
import type { ToolProps } from '../ToolApp';
import { canvasToBlob, closePdf, openPdf, parseRanges, renderPage } from '../../lib/pdfRender';
import { baseName, downloadBlob, downloadZip, formatBytes } from '../../lib/files';

type Fmt = 'jpeg' | 'png';
interface Out {
  n: number;
  blob: Blob;
  url: string;
  w: number;
  h: number;
}

const DPI_WORD: Record<number, string> = { 72: 'Screen', 150: 'Standard', 300: 'Print' };

export default function PdfToImagesTool({ tool, initialFiles }: ToolProps) {
  const [file, setFile] = useState<File | null>(null);
  const [count, setCount] = useState(0);
  const [fmt, setFmt] = useState<Fmt>('jpeg');
  const [dpi, setDpi] = useState(150);
  const [quality, setQuality] = useState(88);
  const [which, setWhich] = useState<'all' | 'some'>('all');
  const [spec, setSpec] = useState('1');
  const [outs, setOuts] = useState<Out[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = useRef(0);

  const reset = () => setOuts((old) => (old.forEach((o) => URL.revokeObjectURL(o.url)), []));

  const load = async (files: File[]) => {
    const f = files[0];
    run.current++;
    reset();
    setFile(f);
    setCount(0);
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

  const range = which === 'all' || !count ? null : parseRanges(spec, count);
  const pageList = !count ? [] : which === 'all' ? Array.from({ length: count }, (_, i) => i + 1) : range && 'groups' in range ? [...new Set(range.groups.flat())] : [];

  const convert = async () => {
    if (!file) return;
    const mine = ++run.current;
    reset();
    setError(null);
    const doc = await openPdf(file).catch((e) => (setError((e as Error).message), null));
    if (!doc) return;
    try {
      for (const [i, n] of pageList.entries()) {
        if (mine !== run.current) return;
        setBusy(`Page ${i + 1} of ${pageList.length}…`);
        const c = await renderPage(doc, n, { dpi, white: fmt === 'jpeg' });
        const blob = await canvasToBlob(c, fmt === 'jpeg' ? 'image/jpeg' : 'image/png', quality / 100);
        const out = { n, blob, url: URL.createObjectURL(blob), w: c.width, h: c.height };
        c.width = c.height = 0;
        if (mine !== run.current) return URL.revokeObjectURL(out.url);
        setOuts((xs) => [...xs, out]);
      }
    } catch (e) {
      if (mine === run.current) setError((e as Error).message);
    } finally {
      closePdf(doc);
      if (mine === run.current) setBusy(null);
    }
  };

  const ext = fmt === 'jpeg' ? 'jpg' : 'png';
  const nameOf = (o: Out) => `${baseName(file!.name)}-page-${String(o.n).padStart(String(count).length, '0')}.${ext}`;
  const total = outs.reduce((s, o) => s + o.blob.size, 0);

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
      <div className="space-y-4">
        <DropZone accept={tool.accepts} multiple={false} onFiles={load} compact={!!file} />
        {file && (
          <p className="text-sm text-muted">
            <span className="font-medium text-ink">{file.name}</span> · {count ? `${count} page${count > 1 ? 's' : ''}` : error ? '' : 'reading…'} · {formatBytes(file.size)}
          </p>
        )}
        {error && <p className="pop text-sm text-bad">{error}</p>}
        {outs.length > 0 && (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <p className="flex-1 font-mono text-xs text-muted">
                {outs.length} image{outs.length > 1 ? 's' : ''} · {formatBytes(total)}
              </p>
              {outs.length > 1 && (
                <button className="btn btn-primary" disabled={!!busy} onClick={() => downloadZip(outs.map((o) => ({ name: nameOf(o), blob: o.blob })), `${baseName(file!.name)}-${ext}.zip`)}>
                  Download all (ZIP)
                </button>
              )}
            </div>
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {outs.map((o) => (
                <li key={o.n} className="panel pop flex flex-col p-2">
                  <div className="grid aspect-[3/4] place-items-center overflow-hidden rounded bg-paper">
                    <img src={o.url} alt={`Page ${o.n}`} className="max-h-full max-w-full shadow-sm" />
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] leading-tight text-muted">
                      p{o.n} · {o.w}×{o.h}
                      <br />
                      {formatBytes(o.blob.size)}
                    </span>
                    <button className="btn px-2 py-1 text-xs" onClick={() => downloadBlob(o.blob, nameOf(o))}>
                      Download
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      <aside className="panel h-fit space-y-5 p-5">
        <Segmented
          label="Format"
          value={fmt}
          onChange={setFmt}
          options={[
            ['jpeg', 'JPG'],
            ['png', 'PNG'],
          ]}
        />
        <Segmented
          label="Resolution"
          value={String(dpi) as '72' | '150' | '300'}
          onChange={(v) => setDpi(+v)}
          options={[
            ['72', '72 dpi'],
            ['150', '150 dpi'],
            ['300', '300 dpi'],
          ]}
        />
        <p className="-mt-3 text-xs text-muted">{DPI_WORD[dpi]}: an A4 page becomes {Math.round(8.27 * dpi)}×{Math.round(11.69 * dpi)} px.</p>
        {fmt === 'jpeg' && <Slider label="Quality" value={quality} min={50} max={100} onChange={setQuality} describe={qualityWord} ends={['Smaller file', 'Sharper image']} />}
        <Segmented
          label="Pages"
          value={which}
          onChange={setWhich}
          options={[
            ['all', 'All pages'],
            ['some', 'Choose'],
          ]}
        />
        {which === 'some' && (
          <label className="block">
            <input className="field font-mono" value={spec} onChange={(e) => setSpec(e.target.value)} placeholder="1-3, 5" aria-label="Pages to convert" />
            {range && 'error' in range && <span className="mt-1 block text-xs text-bad">{range.error}</span>}
          </label>
        )}
        <button className="btn btn-primary w-full py-3 text-base" disabled={!!busy || !pageList.length} onClick={convert}>
          {busy ?? (pageList.length ? `Convert ${pageList.length} page${pageList.length > 1 ? 's' : ''} to ${ext.toUpperCase()}` : 'Add a PDF')}
        </button>
      </aside>
    </div>
  );
}
