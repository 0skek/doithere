import { useEffect, useMemo, useRef, useState } from 'react';
import DropZone from '../DropZone';
import { makeSampleImage } from '../../lib/sample';
import type { ToolProps } from '../ToolApp';
import { Segmented, Slider } from '../controls';
import { decodeToBitmap } from '../../lib/decode';
import { baseName, downloadBlob } from '../../lib/files';

// Ramps go dark → light (for light-on-dark output we flip them).
const CHARSETS: Record<string, { label: string; ramp: string }> = {
  standard: { label: 'Standard', ramp: '@%#*+=-:. ' },
  detailed: { label: 'Detailed', ramp: '$@B%8&WM#*oahkbdpqwmZO0QLCJUYXzcvunxrjft/\\|()1{}[]?-_+~<>i!lI;:,"^`\'. ' },
  blocks: { label: 'Blocks', ramp: '█▓▒░ ' },
  binary: { label: 'Binary', ramp: '10 ' },
};

interface Settings {
  cols: number;
  charset: string;
  color: boolean;
  invert: boolean;
  contrast: number;
  bg: 'dark' | 'light';
}

interface Grid {
  cols: number;
  rows: number;
  chars: string[];
  colors: Uint8ClampedArray; // rgb per cell
}

// Monospace cells are ~2× taller than wide; sample rows at half density to keep proportions.
const CELL_ASPECT = 0.5;

function buildGrid(bmp: ImageBitmap, s: Settings): Grid {
  const cols = s.cols;
  const rows = Math.max(1, Math.round((bmp.height / bmp.width) * cols * CELL_ASPECT));
  const c = new OffscreenCanvas(cols, rows);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, cols, rows);
  const px = ctx.getImageData(0, 0, cols, rows).data;

  let ramp = CHARSETS[s.charset].ramp;
  // Dark background: bright pixels should get dense glyphs, so flip the ramp.
  if ((s.bg === 'dark') !== s.invert) ramp = [...ramp].reverse().join('');
  const glyphs = [...ramp];
  const k = (259 * (s.contrast + 255)) / (255 * (259 - s.contrast));

  const chars: string[] = new Array(cols * rows);
  const colors = new Uint8ClampedArray(cols * rows * 3);
  for (let i = 0; i < cols * rows; i++) {
    const r = px[i * 4];
    const g = px[i * 4 + 1];
    const b = px[i * 4 + 2];
    const a = px[i * 4 + 3] / 255;
    // Transparent pixels read as background.
    let lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) * a + (s.bg === 'dark' ? 0 : 255) * (1 - a);
    lum = Math.min(255, Math.max(0, k * (lum - 128) + 128));
    chars[i] = glyphs[Math.min(glyphs.length - 1, Math.floor((lum / 256) * glyphs.length))];
    colors[i * 3] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;
  }
  return { cols, rows, chars, colors };
}

function toText(g: Grid) {
  const lines: string[] = [];
  for (let y = 0; y < g.rows; y++) lines.push(g.chars.slice(y * g.cols, (y + 1) * g.cols).join('').replace(/\s+$/, ''));
  return lines.join('\n');
}

function draw(canvas: HTMLCanvasElement, g: Grid, s: Settings, fontPx: number) {
  // Monospace glyphs are ~0.6em wide; cell height follows the sampling aspect so proportions hold.
  const cw = fontPx * 0.6;
  const ch = cw / CELL_ASPECT;
  canvas.width = Math.ceil(g.cols * cw);
  canvas.height = Math.ceil(g.rows * ch);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = s.bg === 'dark' ? '#0d0d0b' : '#fbfaf6';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.font = `${fontPx}px ui-monospace, Menlo, Consolas, monospace`;
  ctx.textBaseline = 'top';
  const mono = s.bg === 'dark' ? '#e9e7dc' : '#16150f';
  for (let y = 0; y < g.rows; y++) {
    for (let x = 0; x < g.cols; x++) {
      const i = y * g.cols + x;
      const c = g.chars[i];
      if (c === ' ') continue;
      ctx.fillStyle = s.color ? `rgb(${g.colors[i * 3]},${g.colors[i * 3 + 1]},${g.colors[i * 3 + 2]})` : mono;
      ctx.fillText(c, x * cw, y * ch);
    }
  }
}

function toHtml(g: Grid, s: Settings) {
  const esc = (c: string) => (c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '&' ? '&amp;' : c);
  let body = '';
  for (let y = 0; y < g.rows; y++) {
    for (let x = 0; x < g.cols; x++) {
      const i = y * g.cols + x;
      const c = esc(g.chars[i]);
      body += s.color && c !== ' ' ? `<span style="color:rgb(${g.colors[i * 3]},${g.colors[i * 3 + 1]},${g.colors[i * 3 + 2]})">${c}</span>` : c;
    }
    body += '\n';
  }
  const bg = s.bg === 'dark' ? '#0d0d0b' : '#fbfaf6';
  const fg = s.bg === 'dark' ? '#e9e7dc' : '#16150f';
  return `<!doctype html><meta charset="utf-8"><title>ASCII art</title><body style="margin:0;background:${bg}"><pre style="font:10px/1.2 ui-monospace,Menlo,Consolas,monospace;color:${fg};margin:16px">${body}</pre></body>`;
}

export default function AsciiTool({ tool, initialFiles }: ToolProps) {
  const [file, setFile] = useState<File | null>(initialFiles[0] ?? null);
  const [bmp, setBmp] = useState<ImageBitmap | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [s, setS] = useState<Settings>({ cols: 120, charset: 'standard', color: false, invert: false, contrast: 20, bg: 'dark' });
  const preview = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!file) return;
    let alive = true;
    setError(null);
    decodeToBitmap(file)
      .then((b) => (alive ? setBmp(b) : b.close()))
      .catch((e) => setError(e.message));
    return () => {
      alive = false;
    };
  }, [file]);

  const grid = useMemo(() => (bmp ? buildGrid(bmp, s) : null), [bmp, s]);

  useEffect(() => {
    if (grid && preview.current) draw(preview.current, grid, s, 10);
  }, [grid, s]);

  const name = file ? baseName(file.name) + '-ascii' : 'ascii';

  if (!file) return <DropZone accept={tool.accepts} multiple={false} onFiles={(f) => setFile(f[0])} sample={makeSampleImage} />;

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
      <div className="space-y-4">
        <DropZone accept={tool.accepts} multiple={false} onFiles={(f) => setFile(f[0])} compact />
        {error && <p className="text-bad">{error}</p>}
        <div className="overflow-auto rounded-xl border border-line" style={{ background: s.bg === 'dark' ? '#0d0d0b' : '#fbfaf6' }}>
          {grid ? <canvas ref={preview} className="block h-auto w-full" style={{ imageRendering: 'auto' }} /> : <div className="h-80 animate-pulse" />}
        </div>
        {grid && (
          <div className="flex flex-wrap gap-2">
            <button
              className="btn btn-primary"
              onClick={async () => {
                await navigator.clipboard.writeText(toText(grid));
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
            >
              {copied ? 'Copied ✓' : 'Copy text'}
            </button>
            <button className="btn" onClick={() => downloadBlob(new Blob([toText(grid)], { type: 'text/plain' }), `${name}.txt`)}>
              .txt
            </button>
            <button
              className="btn"
              onClick={() => {
                const c = document.createElement('canvas');
                draw(c, grid, s, 20); // 2× for crisp PNGs
                c.toBlob((b) => b && downloadBlob(b, `${name}.png`), 'image/png');
              }}
            >
              .png
            </button>
            <button className="btn" onClick={() => downloadBlob(new Blob([toHtml(grid, s)], { type: 'text/html' }), `${name}.html`)}>
              .html
            </button>
            <span className="ml-auto self-center font-mono text-xs text-muted">
              {grid.cols}×{grid.rows} chars
            </span>
          </div>
        )}
      </div>

      <aside className="panel h-fit space-y-5 p-5">
        <Slider label="Width" value={s.cols} min={40} max={300} step={4} suffix=" cols" onChange={(cols) => setS({ ...s, cols })} />
        <label className="block">
          <span className="label mb-2 block">Characters</span>
          <select className="field" value={s.charset} onChange={(e) => setS({ ...s, charset: e.target.value })}>
            {Object.entries(CHARSETS).map(([k, c]) => (
              <option key={k} value={k}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <Slider label="Contrast" value={s.contrast} min={-100} max={150} step={5} onChange={(contrast) => setS({ ...s, contrast })} />
        <Segmented
          label="Background"
          value={s.bg}
          options={[
            ['dark', 'Dark'],
            ['light', 'Light'],
          ]}
          onChange={(bg) => setS({ ...s, bg })}
        />
        <div className="space-y-2 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" className="accent-[var(--color-accent)]" checked={s.color} onChange={(e) => setS({ ...s, color: e.target.checked })} /> Colour
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" className="accent-[var(--color-accent)]" checked={s.invert} onChange={(e) => setS({ ...s, invert: e.target.checked })} /> Invert
          </label>
        </div>
      </aside>
    </div>
  );
}
