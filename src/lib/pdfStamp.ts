/**
 * Drawing text onto existing PDF pages (page numbers, watermarks).
 *
 * Callers think in the page as it is *shown*: origin bottom-left, u to the
 * right, v up, angles counter-clockwise. Pages with a /Rotate flag store their
 * content sideways, so every point and angle is mapped back into the page's
 * own coordinates here. Positions are relative to the crop box (what viewers
 * display), not the media box.
 */
import type { PDFFont, PDFImage, PDFPage, RGB } from 'pdf-lib';
import { winAnsi } from './pdf';

type PdfLib = typeof import('pdf-lib');

/** Rotation in 0/90/180/270, normalised. */
const rotationOf = (page: PDFPage) => (((page.getRotation().angle % 360) + 360) % 360) as 0 | 90 | 180 | 270;

/** The page's displayed size in points. */
export function visualSize(page: PDFPage) {
  const b = page.getCropBox();
  return rotationOf(page) % 180 ? { w: b.height, h: b.width } : { w: b.width, h: b.height };
}

/** Shown-page point -> the page's own user-space point. */
function toPage(page: PDFPage, u: number, v: number): [number, number] {
  const { x: bx, y: by, width: W, height: H } = page.getCropBox();
  switch (rotationOf(page)) {
    case 90:
      return [bx + W - v, by + u];
    case 180:
      return [bx + W - u, by + H - v];
    case 270:
      return [bx + v, by + H - u];
    default:
      return [bx + u, by + v];
  }
}

export interface StampText {
  text: string;
  font: PDFFont;
  size: number;
  color: RGB;
  opacity?: number;
  /** Anchor point on the shown page. */
  u: number;
  v: number;
  /** Which point of the text sits on the anchor: 0 = start, 0.5 = middle, 1 = end. */
  ax?: number;
  /** 0 = baseline, 0.5 = halfway up the capitals. */
  ay?: number;
  /** Counter-clockwise, in degrees, as seen on the shown page. */
  angle?: number;
}

/** Helvetica's capital height is 0.718 em. */
const CAP = 0.718;

export function stampText(lib: PdfLib, page: PDFPage, s: StampText) {
  const text = winAnsi(s.text);
  const tw = s.font.widthOfTextAtSize(text, s.size);
  const th = s.size * CAP;
  const a = ((s.angle ?? 0) * Math.PI) / 180;
  const dx = -(s.ax ?? 0) * tw;
  const dy = -(s.ay ?? 0) * th;
  const ou = s.u + dx * Math.cos(a) - dy * Math.sin(a);
  const ov = s.v + dx * Math.sin(a) + dy * Math.cos(a);
  const [x, y] = toPage(page, ou, ov);
  page.drawText(text, {
    x,
    y,
    size: s.size,
    font: s.font,
    color: s.color,
    opacity: s.opacity,
    rotate: lib.degrees((s.angle ?? 0) + rotationOf(page)),
  });
}

/**
 * Draw an embedded image with its bottom-left corner at (u, v) on the shown
 * page, upright as seen. Width and height are in points.
 */
export function stampImage(lib: PdfLib, page: PDFPage, img: PDFImage, box: { u: number; v: number; w: number; h: number }) {
  const [x, y] = toPage(page, box.u, box.v);
  page.drawImage(img, { x, y, width: box.w, height: box.h, rotate: lib.degrees(rotationOf(page)) });
}

/**
 * Re-draw every page as a JPEG, so stamped text becomes part of the picture
 * and can't be selected or deleted. Text in the result is no longer searchable.
 */
export async function flattenPdf(bytes: Uint8Array, dpi: number, onPage?: (n: number, of: number) => void): Promise<Uint8Array> {
  const [{ PDFDocument }, { openPdf, closePdf, pageSize, renderPage }, { encodeImage }] = await Promise.all([
    import('pdf-lib'),
    import('./pdfRender'),
    import('./imageClient'),
  ]);
  const src = await openPdf(bytes.slice().buffer as ArrayBuffer);
  const out = await PDFDocument.create();
  try {
    for (let n = 1; n <= src.numPages; n++) {
      onPage?.(n, src.numPages);
      const size = await pageSize(src, n);
      const c = await renderPage(src, n, { dpi });
      const img = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
      c.width = c.height = 0;
      const jpg = await encodeImage(img, 'jpeg', 82);
      out.addPage([size.w, size.h]).drawImage(await out.embedJpg(jpg), { x: 0, y: 0, width: size.w, height: size.h });
    }
  } finally {
    closePdf(src);
  }
  return out.save({ useObjectStreams: true });
}
