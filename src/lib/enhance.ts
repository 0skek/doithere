/**
 * Small pixel filters shared by the exam, merger and scanner tools. All work
 * in place on ImageData and are cheap enough for the main thread at form sizes.
 */
import { Pica } from 'pica';

const lum = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;

function percentile(hist: Uint32Array, total: number, p: number) {
  let acc = 0;
  const target = total * p;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc >= target) return i;
  }
  return 255;
}

/**
 * "Clean paper": stretch levels so the paper turns white and ink turns dark,
 * keeping colour (blue ink stays blue). For signatures, thumbs and scans.
 */
export function cleanPaper(img: ImageData, strength = 1) {
  const d = img.data;
  const hist = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 4) hist[Math.round(lum(d[i], d[i + 1], d[i + 2]))]++;
  const n = d.length / 4;
  // Paper dominates most crops: its brightness is around the upper-middle of the histogram.
  const paper = percentile(hist, n, 0.6);
  const ink = percentile(hist, n, 0.01);
  const white = Math.max(ink + 40, paper * (1 - 0.1 * strength));
  const black = Math.min(white - 40, ink + (paper - ink) * 0.15 * strength);
  const scale = 255 / (white - black);
  for (let i = 0; i < d.length; i += 4) {
    for (let c = 0; c < 3; c++) d[i + c] = Math.max(0, Math.min(255, (d[i + c] - black) * scale));
    d[i + 3] = 255;
  }
  return img;
}

export function greyscale(img: ImageData) {
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const v = lum(d[i], d[i + 1], d[i + 2]);
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  return img;
}

/**
 * Black & white with a local (adaptive) threshold, so shadows and uneven
 * lighting across a phone photo don't turn whole regions black.
 * Pixel is ink when darker than (local mean x (1 − k)); local mean via an integral image.
 */
export function blackAndWhite(img: ImageData, k = 0.12) {
  const { width: w, height: h, data: d } = img;
  const g = new Float32Array(w * h);
  for (let i = 0, p = 0; p < g.length; i += 4, p++) g[p] = lum(d[i], d[i + 1], d[i + 2]);
  const W = w + 1;
  const integral = new Float64Array(W * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += g[y * w + x];
      integral[(y + 1) * W + x + 1] = integral[y * W + x + 1] + row;
    }
  }
  const r = Math.max(8, Math.round(Math.max(w, h) / 40));
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(w, x + r + 1);
      const sum = integral[y1 * W + x1] - integral[y0 * W + x1] - integral[y1 * W + x0] + integral[y0 * W + x0];
      const mean = sum / ((x1 - x0) * (y1 - y0));
      const v = g[y * w + x] < mean * (1 - k) ? 0 : 255;
      const i = (y * w + x) * 4;
      d[i] = d[i + 1] = d[i + 2] = v;
      d[i + 3] = 255;
    }
  }
  return img;
}

/**
 * Is the background light? Samples the top strip and the upper halves of the
 * side strips (shoulders fill the bottom of a passport photo).
 */
export function backgroundCheck(img: ImageData): { light: boolean; neutral: boolean; mean: number } {
  const { width: w, height: h, data: d } = img;
  const bw = Math.max(2, Math.round(w * 0.07));
  const bh = Math.max(2, Math.round(h * 0.07));
  let sum = 0;
  let chroma = 0;
  let n = 0;
  const take = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    sum += lum(d[i], d[i + 1], d[i + 2]);
    chroma += Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]);
    n++;
  };
  for (let y = 0; y < bh; y++) for (let x = 0; x < w; x += 2) take(x, y);
  for (let y = bh; y < h / 2; y += 2) {
    for (let x = 0; x < bw; x++) take(x, y);
    for (let x = w - bw; x < w; x++) take(x, y);
  }
  const mean = sum / n;
  return { light: mean >= 190, neutral: chroma / n < 40, mean };
}

let pica: Pica | null = null;

/**
 * Crop a source rect out of an image and resample it to exactly owxoh with
 * Lanczos (sharp at small exam sizes). Transparent pixels become white,
 * because every form format here is JPEG.
 */
export async function cropResize(src: CanvasImageSource, rect: { x: number; y: number; w: number; h: number }, ow: number, oh: number): Promise<ImageData> {
  // No need to copy a 48 MP crop at full size for a 200 px output: 4x the output is plenty for Lanczos.
  const f = Math.min(1, (ow * 4) / rect.w, (oh * 4) / rect.h);
  const sw = Math.max(1, Math.round(rect.w * f));
  const sh = Math.max(1, Math.round(rect.h * f));
  const a = document.createElement('canvas');
  a.width = sw;
  a.height = sh;
  const actx = a.getContext('2d')!;
  actx.fillStyle = '#fff';
  actx.fillRect(0, 0, sw, sh);
  actx.drawImage(src, rect.x, rect.y, rect.w, rect.h, 0, 0, sw, sh);
  const b = document.createElement('canvas');
  b.width = ow;
  b.height = oh;
  pica ??= new Pica({ features: ['js', 'wasm', 'ww'] });
  await pica.resize(a, b, { filter: 'lanczos3', unsharpAmount: ow < sw ? 50 : 0, unsharpRadius: 0.6, unsharpThreshold: 2 });
  return b.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, ow, oh);
}
