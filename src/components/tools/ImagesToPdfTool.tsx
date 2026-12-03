import { useEffect, useRef, useState } from 'react';
import DropZone from '../DropZone';
import SortList from '../SortList';
import { Segmented } from '../controls';
import type { ToolProps } from '../ToolApp';
import { addImagePage, loadPdfLib, MM, pdfBlob, type ImagePageLayout, type Paper } from '../../lib/pdf';
import { makeSampleImage } from '../../lib/sample';
import { baseName, downloadBlob, formatBytes } from '../../lib/files';

interface Item {
  id: string;
  file: File;
  thumb: string | null;
}

// Formats <img> can show; HEIC gets a label instead of a preview.
const VIEWABLE = ['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif', 'image/bmp'];
const MARGINS = { none: 0, small: 10 * MM, large: 20 * MM } as const;
let seq = 0;

export default function ImagesToPdfTool({ tool, initialFiles }: ToolProps) {
  const [items, setItems] = useState<Item[]>([]);
  const [paper, setPaper] = useState<Paper | 'fit'>('a4');
  const [orient, setOrient] = useState<ImagePageLayout['orient']>('auto');
  const [margin, setMargin] = useState<keyof typeof MARGINS>('small');
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const urls = useRef(new Set<string>());

  const add = (files: File[]) => {
    const fresh = files.map((file) => {
      const thumb = VIEWABLE.includes(file.type) ? URL.createObjectURL(file) : null;
      if (thumb) urls.current.add(thumb);
      return { id: `i${++seq}`, file, thumb };
    });
    setItems((xs) => [...xs, ...fresh]);
    setResult(null);
  };

  useEffect(() => {
    if (initialFiles.length) add(initialFiles);
    const set = urls.current;
    return () => set.forEach((u) => URL.revokeObjectURL(u));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const make = async () => {
    setError(null);
    setResult(null);
    try {
      const { PDFDocument } = await loadPdfLib();
      const doc = await PDFDocument.create();
      for (const [i, it] of items.entries()) {
        setBusy(`Adding ${i + 1} of ${items.length}…`);
        await addImagePage(doc, it.file, { paper, orient, margin: MARGINS[margin] });
      }
      setBusy('Saving…');
      const blob = pdfBlob(await doc.save());
      downloadBlob(blob, `${baseName(items[0].file.name)}${items.length > 1 ? `-and-${items.length - 1}-more` : ''}.pdf`);
      setResult(`${items.length}-page PDF · ${formatBytes(blob.size)}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const changed = (fn: () => void) => () => (fn(), setResult(null));

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
      <div className="space-y-4">
        <DropZone accept={tool.accepts} multiple onFiles={add} compact={items.length > 0} sample={makeSampleImage} />
        {items.length > 0 && (
          <SortList
            items={items}
            onChange={(xs) => (setItems(xs), setResult(null))}
            label={(x) => x.file.name}
            render={(x) => (
              <div className="flex items-center gap-3">
                <div className="grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded border border-line bg-paper">
                  {x.thumb ? <img src={x.thumb} alt="" className="h-full w-full object-cover" /> : <span className="font-mono text-[10px] uppercase text-muted">{x.file.name.split('.').pop()}</span>}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{x.file.name}</p>
                  <p className="font-mono text-xs text-muted">{formatBytes(x.file.size)}</p>
                </div>
              </div>
            )}
          />
        )}
      </div>
      <aside className="panel h-fit space-y-5 p-5">
        <label className="block">
          <span className="label mb-2 block">Page size</span>
          <select className="field" value={paper} onChange={(e) => changed(() => setPaper(e.target.value as Paper | 'fit'))()}>
            <option value="a4">A4</option>
            <option value="letter">US Letter</option>
            <option value="legal">Legal</option>
            <option value="fit">Same shape as each image</option>
          </select>
        </label>
        {paper !== 'fit' && (
          <Segmented
            label="Orientation"
            value={orient}
            onChange={(v) => changed(() => setOrient(v))()}
            options={[
              ['auto', 'Auto'],
              ['portrait', 'Portrait'],
              ['landscape', 'Landscape'],
            ]}
          />
        )}
        <Segmented
          label="Margin"
          value={margin}
          onChange={(v) => changed(() => setMargin(v))()}
          options={[
            ['none', 'None'],
            ['small', 'Small'],
            ['large', 'Large'],
          ]}
        />
        <p className="text-xs text-muted">JPG and PNG go in untouched, so the PDF is about as big as your images. Need it smaller? Run it through Compress PDF afterwards.</p>
        <button className="btn btn-primary w-full py-3 text-base" disabled={!!busy || !items.length} onClick={make}>
          {busy ?? (items.length ? `Make PDF (${items.length} page${items.length > 1 ? 's' : ''})` : 'Add images')}
        </button>
        {result && <p className="pop text-sm text-good">✓ Downloaded · {result}</p>}
        {error && <p className="pop text-sm text-bad">{error}</p>}
      </aside>
    </div>
  );
}
