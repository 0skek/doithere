import { useEffect, useMemo, useState } from 'react';
import DropZone from '../DropZone';
import { Segmented } from '../controls';
import type { ToolProps } from '../ToolApp';
import { loadForEdit, loadPdfLib, pdfBlob } from '../../lib/pdf';
import { parseRanges } from '../../lib/pdfRender';
import { baseName, downloadBlob, downloadZip, formatBytes } from '../../lib/files';

type Mode = 'extract' | 'ranges' | 'each';

const label = (g: number[]) => (g.length === 1 ? `${g[0]}` : `${g[0]}-${g[g.length - 1]}`);

export default function PdfSplitTool({ tool, initialFiles }: ToolProps) {
  const [file, setFile] = useState<File | null>(null);
  const [count, setCount] = useState(0);
  const [mode, setMode] = useState<Mode>('extract');
  const [spec, setSpec] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const load = async (files: File[]) => {
    const f = files[0];
    setFile(f);
    setCount(0);
    setError(null);
    setResult(null);
    try {
      const doc = await loadForEdit(f);
      setCount(doc.getPageCount());
      setSpec(doc.getPageCount() > 1 ? `1-${Math.min(2, doc.getPageCount())}` : '1');
    } catch (e) {
      setError((e as Error).message);
    }
  };

  useEffect(() => {
    if (initialFiles.length) load(initialFiles);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const parsed = useMemo(() => {
    if (!count) return null;
    if (mode === 'each') return { groups: Array.from({ length: count }, (_, i) => [i + 1]) };
    const r = parseRanges(spec, count);
    if ('error' in r || mode === 'ranges') return r;
    return { groups: [r.groups.flat()] };
  }, [count, mode, spec]);

  const groups = parsed && 'groups' in parsed ? parsed.groups : null;

  const run = async () => {
    if (!file || !groups) return;
    setBusy(true);
    setError(null);
    try {
      const { PDFDocument } = await loadPdfLib();
      const src = await loadForEdit(file);
      const outs: { name: string; blob: Blob }[] = [];
      for (const g of groups) {
        const out = await PDFDocument.create();
        (await out.copyPages(src, g.map((n) => n - 1))).forEach((p) => out.addPage(p));
        const name = mode === 'extract' ? `${baseName(file.name)}-extract.pdf` : `${baseName(file.name)}-p${label(g)}.pdf`;
        outs.push({ name, blob: pdfBlob(await out.save()) });
      }
      if (outs.length === 1) downloadBlob(outs[0].blob, outs[0].name);
      else await downloadZip(outs, `${baseName(file.name)}-split.zip`);
      const size = outs.reduce((s, o) => s + o.blob.size, 0);
      setResult(outs.length === 1 ? `${groups[0].length}-page PDF · ${formatBytes(size)}` : `${outs.length} PDFs in a ZIP · ${formatBytes(size)}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const pagesOut = groups?.reduce((s, g) => s + g.length, 0) ?? 0;

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
      <div className="space-y-4">
        <DropZone accept={tool.accepts} multiple={false} onFiles={load} compact={!!file} />
        {file && (
          <div className="panel p-4">
            <p className="truncate font-medium">{file.name}</p>
            <p className="font-mono text-xs text-muted">{count ? `${count} page${count > 1 ? 's' : ''} · ${formatBytes(file.size)}` : error ? '' : 'reading…'}</p>
            {groups && (
              <div className="mt-4">
                <p className="label mb-2">You'll get</p>
                <ul className="flex flex-wrap gap-2">
                  {groups.slice(0, 40).map((g, i) => (
                    <li key={i} className="rounded border border-line bg-paper px-2 py-1 font-mono text-xs">
                      {mode === 'extract' ? `1 PDF · pages ${g.length > 6 ? `${g.slice(0, 6).join(', ')}…` : g.join(', ')}` : `p${label(g)}`}
                    </li>
                  ))}
                  {groups.length > 40 && <li className="px-2 py-1 font-mono text-xs text-muted">+{groups.length - 40} more</li>}
                </ul>
              </div>
            )}
          </div>
        )}
        {error && <p className="pop text-sm text-bad">{error}</p>}
      </div>
      <aside className="panel h-fit space-y-5 p-5">
        <Segmented
          label="Split how"
          value={mode}
          onChange={(m) => (setMode(m), setResult(null))}
          options={[
            ['extract', 'Pick pages'],
            ['ranges', 'By range'],
            ['each', 'Every page'],
          ]}
        />
        {mode !== 'each' && (
          <label className="block">
            <span className="label mb-2 block">{mode === 'extract' ? 'Pages to keep' : 'Ranges (one PDF each)'}</span>
            <input className="field font-mono" disabled={!count} value={spec} onChange={(e) => (setSpec(e.target.value), setResult(null))} placeholder="1-3, 5, 8-" aria-label="Page ranges" />
            <span className="mt-1 block text-xs text-muted">Like 1-3, 5, 8- (8- means 8 to the end).</span>
          </label>
        )}
        {parsed && 'error' in parsed && <p className="text-sm text-bad">{parsed.error}</p>}
        <button className="btn btn-primary w-full py-3 text-base" disabled={busy || !groups} onClick={run}>
          {busy
            ? 'Splitting…'
            : !groups
              ? 'Add a PDF'
              : groups.length === 1
                ? `Download PDF (${pagesOut} page${pagesOut > 1 ? 's' : ''})`
                : `Download ${groups.length} PDFs (ZIP)`}
        </button>
        {result && <p className="pop text-sm text-good">✓ Downloaded · {result}</p>}
      </aside>
    </div>
  );
}
