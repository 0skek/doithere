/**
 * Thin helpers over pdf-lib (loaded lazily, only by the tools that make PDFs).
 * The built-in Helvetica only covers Latin-1 (WinAnsi), so text is sanitised:
 * smart quotes and dashes are mapped, ₹ becomes "Rs.", anything else
 * unsupported becomes "?" rather than crashing the export.
 */
import type { PDFDocument, PDFFont, PDFPage, RGB } from 'pdf-lib';

export const loadPdfLib = () => import('pdf-lib');

const MAP: Record<string, string> = {
  '₹': 'Rs.',
  '‘': "'",
  '’': "'",
  '“': '"',
  '”': '"',
  '–': '-',
  '—': '-',
  '…': '...',
  '×': 'x',
  '•': '-',
  ' ': ' ',
};

const printable = (ch: string) => {
  const c = ch.codePointAt(0)!;
  return (c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff);
};

export function winAnsi(s: string): string {
  let out = '';
  for (const ch of s.normalize('NFC')) {
    if (MAP[ch]) out += MAP[ch];
    else if (ch === '\n' || ch === '\t') out += ' ';
    else out += printable(ch) ? ch : '?';
  }
  return out;
}

/** True when some characters can't be printed with the built-in PDF font (e.g. Devanagari). */
export const hasUnprintable = (s: string) => [...s.normalize('NFC')].some((ch) => !MAP[ch] && ch !== '\n' && ch !== '\t' && !printable(ch));

/** Greedy word wrap to a width in points. Long unbroken words are split. */
export function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  for (const para of text.split('\n')) {
    const words = winAnsi(para).split(/\s+/).filter(Boolean);
    let line = '';
    for (let w of words) {
      while (font.widthOfTextAtSize(w, size) > width) {
        // Split an over-long word (a GSTIN-less URL, a long ID) across lines.
        let i = w.length - 1;
        while (i > 1 && font.widthOfTextAtSize(w.slice(0, i), size) > width) i--;
        if (line) lines.push(line);
        lines.push(w.slice(0, i));
        line = '';
        w = w.slice(i);
      }
      const next = line ? `${line} ${w}` : w;
      if (font.widthOfTextAtSize(next, size) <= width) line = next;
      else {
        lines.push(line);
        line = w;
      }
    }
    lines.push(line);
  }
  return lines;
}

export interface TextOpts {
  font: PDFFont;
  size: number;
  color?: RGB;
  align?: 'left' | 'right' | 'center';
  /** For right/center alignment: the box width starting at x. */
  width?: number;
}

/** Draw one line; y is the baseline in PDF coordinates (origin bottom-left). */
export function text(page: PDFPage, s: string, x: number, y: number, o: TextOpts) {
  const t = winAnsi(s);
  const w = o.font.widthOfTextAtSize(t, o.size);
  const dx = o.align === 'right' ? (o.width ?? 0) - w : o.align === 'center' ? ((o.width ?? 0) - w) / 2 : 0;
  page.drawText(t, { x: x + dx, y, size: o.size, font: o.font, color: o.color });
}

export const A4 = { w: 595.28, h: 841.89 };
export const MM = 72 / 25.4;

export const PAPER = {
  a4: { w: 595.28, h: 841.89, label: 'A4' },
  letter: { w: 612, h: 792, label: 'US Letter' },
  legal: { w: 612, h: 1008, label: 'Legal' },
} as const;
export type Paper = keyof typeof PAPER;

/** Open a PDF for editing with pdf-lib, with messages people can act on. */
export async function loadForEdit(file: Blob) {
  const { PDFDocument } = await loadPdfLib();
  const bytes = await file.arrayBuffer();
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (e) {
    const msg = String((e as Error)?.message ?? '');
    if (/encrypt/i.test(msg)) throw new Error('This PDF is password-protected. Save a copy without the password in your PDF reader, then try again.');
    throw new Error('Could not read this PDF. It may be damaged or not really a PDF.');
  }
}

export const pdfBlob = (bytes: Uint8Array) => new Blob([bytes as BlobPart], { type: 'application/pdf' });

/**
 * Turn any image file into something pdf-lib can embed (JPEG or PNG only).
 * JPEGs and PNGs go in byte-for-byte (no quality loss, no growth) unless the
 * JPEG relies on EXIF rotation, which PDFs ignore - then the pixels are rotated
 * and re-encoded. Every other format (HEIC, WebP, AVIF...) becomes a JPEG.
 */
export async function imageForPdf(file: File): Promise<{ bytes: Uint8Array; kind: 'jpg' | 'png' }> {
  if (file.type === 'image/png') return { bytes: new Uint8Array(await file.arrayBuffer()), kind: 'png' };
  if (file.type === 'image/jpeg') {
    const { orientation } = await import('exifr');
    const o = await orientation(file).catch(() => undefined);
    if (!o || o === 1) return { bytes: new Uint8Array(await file.arrayBuffer()), kind: 'jpg' };
  }
  const { decodeToBitmap, assertSize } = await import('./decode');
  const bmp = await decodeToBitmap(file);
  assertSize(bmp.width, bmp.height);
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
  return { bytes: new Uint8Array(await blob.arrayBuffer()), kind: 'jpg' };
}

export interface ImagePageLayout {
  /** 'fit' = the page takes the image's shape (scaled to A4 size). */
  paper: Paper | 'fit';
  orient: 'auto' | 'portrait' | 'landscape';
  /** Margin in points. */
  margin: number;
}

/** Add one image as a page, centred and scaled to fit inside the margins. */
export async function addImagePage(doc: PDFDocument, file: File, layout: ImagePageLayout) {
  const { bytes, kind } = await imageForPdf(file);
  let img;
  try {
    img = kind === 'png' ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
  } catch {
    throw new Error(`${file.name}: this image could not be added to the PDF.`);
  }
  const landscape = img.width > img.height;
  let pw: number, ph: number;
  if (layout.paper === 'fit') {
    const k = Math.min(A4.w / Math.min(img.width, img.height), A4.h / Math.max(img.width, img.height));
    pw = img.width * k + layout.margin * 2;
    ph = img.height * k + layout.margin * 2;
  } else {
    const p = PAPER[layout.paper];
    const wide = layout.orient === 'landscape' || (layout.orient === 'auto' && landscape);
    [pw, ph] = wide ? [p.h, p.w] : [p.w, p.h];
  }
  const page = doc.addPage([pw, ph]);
  const bw = pw - layout.margin * 2;
  const bh = ph - layout.margin * 2;
  const k = Math.min(bw / img.width, bh / img.height);
  const w = img.width * k;
  const h = img.height * k;
  page.drawImage(img, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
}
