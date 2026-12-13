import { useEffect, useMemo, useState } from 'react';
import DropZone from '../DropZone';
import { Segmented, Slider } from '../controls';
import type { ToolProps } from '../ToolApp';
import { decodeToBitmap } from '../../lib/decode';
import { downloadBlob, downloadZip } from '../../lib/files';

type Mode = 'image' | 'letter';
type Shape = 'square' | 'rounded' | 'circle';

const FONT = '"Bricolage Grotesque Variable", system-ui, sans-serif';

/** Pack PNGs into one .ico (PNG-in-ICO: every browser and Windows since Vista read it). */
export async function makeIco(pngs: { size: number; blob: Blob }[]): Promise<Blob> {
  const datas = await Promise.all(pngs.map(async (p) => new Uint8Array(await p.blob.arrayBuffer())));
  const head = new DataView(new ArrayBuffer(6 + 16 * pngs.length));
  head.setUint16(2, 1, true); // type: icon
  head.setUint16(4, pngs.length, true);
  let offset = head.byteLength;
  pngs.forEach((p, i) => {
    const e = 6 + i * 16;
    head.setUint8(e, p.size >= 256 ? 0 : p.size);
    head.setUint8(e + 1, p.size >= 256 ? 0 : p.size);
    head.setUint16(e + 4, 1, true); // colour planes
    head.setUint16(e + 6, 32, true); // bits per pixel
    head.setUint32(e + 8, datas[i].byteLength, true);
    head.setUint32(e + 12, offset, true);
    offset += datas[i].byteLength;
  });
  return new Blob([head.buffer, ...datas.map((d) => d as BlobPart)], { type: 'image/x-icon' });
}

/** Halve step by step: one big jump to 16 px turns logos to mush. */
function scaleTo(src: HTMLCanvasElement, n: number, opaque?: string) {
  let cur: HTMLCanvasElement = src;
  while (cur.width / 2 >= n * 1.5) {
    const half = document.createElement('canvas');
    half.width = half.height = Math.round(cur.width / 2);
    const g = half.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(cur, 0, 0, half.width, half.height);
    cur = half;
  }
  const out = document.createElement('canvas');
  out.width = out.height = n;
  const g = out.getContext('2d')!;
  if (opaque) {
    g.fillStyle = opaque;
    g.fillRect(0, 0, n, n);
  }
  g.imageSmoothingQuality = 'high';
  g.drawImage(cur, 0, 0, n, n);
  return out;
}

const png = (c: HTMLCanvasElement) => new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Export failed'))), 'image/png'));

function clipShape(g: CanvasRenderingContext2D, n: number, shape: Shape) {
  g.beginPath();
  if (shape === 'circle') g.arc(n / 2, n / 2, n / 2, 0, Math.PI * 2);
  else g.roundRect(0, 0, n, n, shape === 'rounded' ? n * 0.22 : 0);
  g.clip();
}

export default function FaviconTool({ tool, initialFiles }: ToolProps) {
  const [mode, setMode] = useState<Mode>(initialFiles.length ? 'image' : 'letter');
  const [bmp, setBmp] = useState<ImageBitmap | null>(null);
  const [fit, setFit] = useState<'cover' | 'contain'>('contain');
  const [pad, setPad] = useState(6);
  const [letters, setLetters] = useState('D');
  const [fg, setFg] = useState('#ffffff');
  const [bg, setBg] = useState('#2b5cff');
  const [clearBg, setClearBg] = useState(true);
  const [shape, setShape] = useState<Shape>('rounded');
  const [site, setSite] = useState('');
  const [master, setMaster] = useState<HTMLCanvasElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = async (files: File[]) => {
    setError(null);
    try {
      const b = await decodeToBitmap(files[0]);
      setBmp((old) => (old?.close(), b));
      setMode('image');
    } catch (e) {
      setError((e as Error).message);
    }
  };

  useEffect(() => {
    if (initialFiles.length) load(initialFiles);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // One 512 px master; every size is scaled down from it.
  useEffect(() => {
    let alive = true;
    (async () => {
      const N = 512;
      const c = document.createElement('canvas');
      c.width = c.height = N;
      const g = c.getContext('2d')!;
      if (mode === 'letter') {
        await document.fonts.load(`700 300px ${FONT}`).catch(() => {});
        clipShape(g, N, shape);
        g.fillStyle = bg;
        g.fillRect(0, 0, N, N);
        const t = [...letters.trim()].slice(0, 2).join('') || '?';
        let size = t.length > 1 ? 280 : 360;
        g.font = `700 ${size}px ${FONT}`;
        while (g.measureText(t).width > N * 0.78 && size > 60) g.font = `700 ${(size -= 10)}px ${FONT}`;
        g.fillStyle = fg;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        // Optical centre: capitals sit a touch high with 'middle', nudge down.
        g.fillText(t, N / 2, N / 2 + size * 0.04);
      } else if (bmp) {
        if (!clearBg || shape !== 'square') {
          clipShape(g, N, shape);
          if (!clearBg) {
            g.fillStyle = bg;
            g.fillRect(0, 0, N, N);
          }
        }
        g.imageSmoothingQuality = 'high';
        if (fit === 'cover') {
          const k = Math.max(N / bmp.width, N / bmp.height);
          g.drawImage(bmp, (N - bmp.width * k) / 2, (N - bmp.height * k) / 2, bmp.width * k, bmp.height * k);
        } else {
          const inner = N * (1 - (2 * pad) / 100);
          const k = Math.min(inner / bmp.width, inner / bmp.height);
          g.drawImage(bmp, (N - bmp.width * k) / 2, (N - bmp.height * k) / 2, bmp.width * k, bmp.height * k);
        }
      } else return alive && setMaster(null);
      if (alive) setMaster(c);
    })();
    return () => {
      alive = false;
    };
  }, [mode, bmp, fit, pad, letters, fg, bg, clearBg, shape]);

  const previews = useMemo(() => {
    if (!master) return null;
    const url = (n: number, opaque?: string) => scaleTo(master, n, opaque).toDataURL('image/png');
    return { s16: url(16), s32: url(32), s180: url(180, '#ffffff') };
  }, [master]);

  const name = site.trim() || 'My site';
  const snippet = `<link rel="icon" href="/favicon.ico" sizes="32x32">
<link rel="icon" href="/icon-192.png" type="image/png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">`;

  const download = async () => {
    if (!master) return;
    setBusy(true);
    try {
      const ico = await makeIco(await Promise.all([16, 32, 48].map(async (n) => ({ size: n, blob: await png(scaleTo(master, n)) }))));
      const theme = mode === 'letter' || !clearBg ? bg : '#ffffff';
      const manifest = JSON.stringify(
        {
          name,
          short_name: name.slice(0, 12),
          icons: [
            { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          ],
          theme_color: theme,
          background_color: theme,
          display: 'standalone',
        },
        null,
        2,
      );
      await downloadZip(
        [
          { name: 'favicon.ico', blob: ico },
          // iOS shows transparent corners as black, so the home-screen icon gets a solid background.
          { name: 'apple-touch-icon.png', blob: await png(scaleTo(master, 180, theme)) },
          { name: 'icon-192.png', blob: await png(scaleTo(master, 192)) },
          { name: 'icon-512.png', blob: await png(scaleTo(master, 512)) },
          { name: 'site.webmanifest', blob: new Blob([manifest], { type: 'application/manifest+json' }) },
          { name: 'add-to-head.html', blob: new Blob([snippet + '\n'], { type: 'text/html' }) },
        ],
        'favicons.zip',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 space-y-4">
        <div className="panel p-4 sm:p-5">
          <Segmented
            label="Start from"
            value={mode}
            onChange={setMode}
            options={[
              ['letter', 'Letters or emoji'],
              ['image', 'Your logo'],
            ]}
          />
          <div key={mode} className="fade-in mt-4 space-y-4">
            {mode === 'image' ? (
              <DropZone accept={tool.accepts} multiple={false} onFiles={load} compact={!!bmp} />
            ) : (
              <div className="grid gap-4 sm:grid-cols-[1fr_auto_auto]">
                <label className="block">
                  <span className="label mb-1.5 block">Letters (1–2)</span>
                  <input className="field text-base" value={letters} maxLength={4} onChange={(e) => setLetters(e.target.value)} aria-label="Letters or emoji" />
                </label>
                <label className="block">
                  <span className="label mb-1.5 block">Text</span>
                  <input type="color" value={fg} onChange={(e) => setFg(e.target.value)} className="h-11 w-14 cursor-pointer rounded-md border border-line bg-transparent p-1" aria-label="Text colour" />
                </label>
                <label className="block">
                  <span className="label mb-1.5 block">Fill</span>
                  <input type="color" value={bg} onChange={(e) => setBg(e.target.value)} className="h-11 w-14 cursor-pointer rounded-md border border-line bg-transparent p-1" aria-label="Fill colour" />
                </label>
              </div>
            )}
            {mode === 'image' && bmp && (
              <div className="grid gap-4 sm:grid-cols-2">
                <Segmented
                  label="Fit"
                  value={fit}
                  onChange={setFit}
                  options={[
                    ['contain', 'Whole logo'],
                    ['cover', 'Fill square'],
                  ]}
                />
                {fit === 'contain' && <Slider label="Padding" value={pad} min={0} max={20} suffix="%" onChange={setPad} />}
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" className="h-4 w-4 accent-[var(--color-accent)]" checked={!clearBg} onChange={(e) => setClearBg(!e.target.checked)} />
                  Background colour
                  {!clearBg && <input type="color" value={bg} onChange={(e) => setBg(e.target.value)} className="ml-1 h-8 w-10 cursor-pointer rounded border border-line bg-transparent p-0.5" aria-label="Background colour" />}
                </label>
              </div>
            )}
          </div>
        </div>
        {previews && (
          <div className="panel fade-in grid gap-5 p-4 sm:grid-cols-2 sm:p-5">
            <div>
              <p className="label mb-2">In a browser tab</p>
              {(['#ffffff', '#202124'] as const).map((tab) => (
                <div key={tab} className="mb-2 flex h-10 items-center gap-2 rounded-t-lg border border-line px-3 text-sm" style={{ background: tab, color: tab === '#ffffff' ? '#202124' : '#e8eaed' }}>
                  <img src={previews.s32} alt="" width={16} height={16} className="h-4 w-4" />
                  <span className="truncate">{name}</span>
                </div>
              ))}
              <div className="mt-3 flex items-end gap-4">
                {[previews.s16, previews.s32].map((u, i) => (
                  <figure key={i} className="text-center">
                    <img src={u} alt={`${i ? 32 : 16} pixel icon`} width={i ? 32 : 16} height={i ? 32 : 16} className="mx-auto [image-rendering:pixelated]" style={{ width: i ? 64 : 48, height: i ? 64 : 48 }} />
                    <figcaption className="mt-1 font-mono text-[11px] text-muted tabular-nums">{i ? '32' : '16'} px, zoomed</figcaption>
                  </figure>
                ))}
              </div>
            </div>
            <div>
              <p className="label mb-2">On a phone home screen</p>
              <div className="grid h-40 place-items-center rounded-xl bg-[linear-gradient(135deg,#3a4a7a,#9a5b7a)]">
                <figure className="text-center">
                  <img src={previews.s180} alt="Home screen icon" width={64} height={64} className="h-16 w-16 rounded-[22%] shadow-lg" />
                  <figcaption className="mt-1.5 text-xs text-white">{name.slice(0, 12)}</figcaption>
                </figure>
              </div>
            </div>
          </div>
        )}
        {error && <p className="pop text-sm text-bad">{error}</p>}
      </div>
      <aside className="panel h-fit min-w-0 space-y-5 p-5">
        <Segmented
          label="Shape"
          value={shape}
          onChange={setShape}
          options={[
            ['square', 'Square'],
            ['rounded', 'Rounded'],
            ['circle', 'Circle'],
          ]}
        />
        <label className="block">
          <span className="label mb-1.5 block">Site name (for the app icon)</span>
          <input className="field text-base" value={site} onChange={(e) => setSite(e.target.value)} placeholder="My site" maxLength={40} />
        </label>
        <button className="btn btn-primary w-full py-3 text-base" disabled={!master || busy} onClick={download}>
          {busy ? 'Packing…' : master ? 'Download all icons (ZIP)' : 'Add your logo'}
        </button>
        <button className="btn w-full" disabled={!master} onClick={async () => master && downloadBlob(await makeIco(await Promise.all([16, 32, 48].map(async (n) => ({ size: n, blob: await png(scaleTo(master, n)) })))), 'favicon.ico')}>
          Just favicon.ico
        </button>
        <div>
          <p className="label mb-1.5">Paste into your &lt;head&gt;</p>
          <pre className="overflow-x-auto rounded-lg border border-line bg-paper p-3 font-mono text-[11px] leading-relaxed">{snippet}</pre>
          <button
            className={`btn mt-2 w-full ${copied ? 'border-good text-good' : ''}`}
            onClick={async () => {
              await navigator.clipboard.writeText(snippet);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            {copied ? <span className="pop">✓ Copied</span> : 'Copy'}
          </button>
        </div>
        <p className="text-xs text-muted">The ZIP holds favicon.ico (16, 32, 48 px), apple-touch-icon.png, 192 and 512 px icons and site.webmanifest. Put them in your site’s root folder.</p>
      </aside>
    </div>
  );
}
