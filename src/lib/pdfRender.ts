/**
 * Reading and drawing PDFs with pdf.js (loaded lazily, only by PDF tools).
 * pdf-lib (lib/pdf.ts) writes PDFs; pdf.js is only used where we need pixels:
 * thumbnails, PDF → JPG, and the "pages become images" compressor.
 * Data files (fonts, CMaps, WASM decoders) come from our own origin, /pdfjs/.
 */
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { assertSize } from './decode';

let lib: Promise<typeof import('pdfjs-dist')> | null = null;

function loadPdfJs() {
  // The legacy build runs on older Android WebViews that the modern build skips.
  lib ??= Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')]).then(
    ([m, worker]) => {
      m.GlobalWorkerOptions.workerSrc = worker.default;
      return m as unknown as typeof import('pdfjs-dist');
    },
  );
  return lib;
}

export class PdfPasswordError extends Error {
  constructor() {
    super('This PDF is password-protected. Open it in a PDF reader, save a copy without the password, and try again.');
  }
}

export async function openPdf(data: Blob | ArrayBuffer): Promise<PDFDocumentProxy> {
  const pdfjs = await loadPdfJs();
  const bytes = new Uint8Array(data instanceof Blob ? await data.arrayBuffer() : data.slice(0));
  try {
    return await pdfjs.getDocument({
      data: bytes,
      cMapUrl: '/pdfjs/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: '/pdfjs/standard_fonts/',
      wasmUrl: '/pdfjs/wasm/',
      iccUrl: '/pdfjs/iccs/',
      useSystemFonts: false,
    }).promise;
  } catch (e) {
    if ((e as Error)?.name === 'PasswordException') throw new PdfPasswordError();
    throw new Error('Could not read this PDF. It may be damaged or not really a PDF.');
  }
}

export interface RenderOpts {
  /** Pixels per inch (PDF units are 1/72 in). */
  dpi?: number;
  /** Or: fit the longer side into this many pixels. */
  maxSide?: number;
  /** Extra rotation in degrees on top of the page's own. */
  rotate?: number;
  /** Paint white under the page (JPG has no transparency). Default true. */
  white?: boolean;
}

/** Render one page (1-based) to a canvas. */
export async function renderPage(doc: PDFDocumentProxy, n: number, o: RenderOpts = {}): Promise<HTMLCanvasElement> {
  const page = await doc.getPage(n);
  const rotation = ((page.rotate + (o.rotate ?? 0)) % 360 + 360) % 360;
  const base = page.getViewport({ scale: 1, rotation });
  let scale = o.maxSide ? o.maxSide / Math.max(base.width, base.height) : (o.dpi ?? 150) / 72;
  // Keep giant pages (posters, engineering drawings) under the memory cap.
  const px = base.width * base.height * scale * scale;
  if (px > 40_000_000) scale *= Math.sqrt(40_000_000 / px);
  const vp = page.getViewport({ scale, rotation });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(vp.width));
  canvas.height = Math.max(1, Math.round(vp.height));
  assertSize(canvas.width, canvas.height);
  const ctx = canvas.getContext('2d', { alpha: false })!;
  if (o.white !== false) {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
  page.cleanup();
  return canvas;
}

export const canvasToBlob = (c: HTMLCanvasElement, type = 'image/jpeg', quality = 0.9) =>
  new Promise<Blob>((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode the page.'))), type, quality));

/** Small JPEG data for page thumbnails. */
export async function thumbnail(doc: PDFDocumentProxy, n: number, maxSide = 220, rotate = 0): Promise<string> {
  const c = await renderPage(doc, n, { maxSide, rotate });
  const url = URL.createObjectURL(await canvasToBlob(c, 'image/jpeg', 0.7));
  c.width = c.height = 0;
  return url;
}

/**
 * Parse "1-3, 5, 8-" style page lists against a page count. Returns groups
 * (one per comma part) of 1-based page numbers, or an error message.
 */
export function parseRanges(input: string, count: number): { groups: number[][] } | { error: string } {
  const groups: number[][] = [];
  const parts = input.split(/[,;]+/).map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return { error: 'Enter at least one page, like 1-3, 5.' };
  for (const part of parts) {
    const m = part.match(/^(\d*)\s*[-–]\s*(\d*)$/) ?? part.match(/^(\d+)$/);
    if (!m) return { error: `“${part}” isn't a page or range. Use forms like 4 or 2-6.` };
    const single = m.length === 2;
    const a = single ? +m[1] : m[1] ? +m[1] : 1;
    const b = single ? a : m[2] ? +m[2] : count;
    if (a < 1 || b < 1) return { error: 'Pages start at 1.' };
    if (a > count || b > count) return { error: `This PDF has ${count} page${count > 1 ? 's' : ''}; “${part}” goes past the end.` };
    const g: number[] = [];
    for (let i = a; a <= b ? i <= b : i >= b; i += a <= b ? 1 : -1) g.push(i);
    groups.push(g);
  }
  return { groups };
}

/** Free the worker-side copy of a document. */
export const closePdf = (doc: PDFDocumentProxy | null | undefined) => doc?.loadingTask.destroy().catch(() => {});

/** A page's displayed size in PDF points, with its rotation applied. */
export async function pageSize(doc: PDFDocumentProxy, n: number) {
  const page = await doc.getPage(n);
  const vp = page.getViewport({ scale: 1, rotation: page.rotate });
  return { w: vp.width, h: vp.height };
}
