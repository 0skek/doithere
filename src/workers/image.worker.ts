/// <reference lib="webworker" />
import * as Comlink from 'comlink';
import type { OutFormat } from '../lib/files';

// Codecs are imported lazily so a JPEG-only session never downloads the AVIF encoder.
async function encodeRaw(img: ImageData, format: OutFormat, quality: number): Promise<ArrayBuffer> {
  switch (format) {
    case 'jpeg': {
      const { default: encode } = await import('@jsquash/jpeg/encode');
      return encode(img, { quality });
    }
    case 'webp': {
      const { default: encode } = await import('@jsquash/webp/encode');
      return encode(img, { quality, method: 4 });
    }
    case 'avif': {
      const { default: encode } = await import('@jsquash/avif/encode');
      // speed 6 trades a little size for a much faster encode in the browser.
      return encode(img, { quality, speed: 6 });
    }
    case 'png': {
      const { default: encode } = await import('@jsquash/png/encode');
      const { default: optimise } = await import('@jsquash/oxipng/optimise');
      return optimise(await encode(img), { level: 2 });
    }
  }
}

function scaleImageData(img: ImageData, factor: number): ImageData {
  const w = Math.max(1, Math.round(img.width * factor));
  const h = Math.max(1, Math.round(img.height * factor));
  const src = new OffscreenCanvas(img.width, img.height);
  src.getContext('2d')!.putImageData(img, 0, 0);
  const dst = new OffscreenCanvas(w, h);
  const ctx = dst.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}

export interface SizedResult {
  buffer: ArrayBuffer;
  quality: number;
  width: number;
  height: number;
  /** false when even the smallest attempt could not reach the target. */
  hitTarget: boolean;
}

export interface RangeResult {
  buffer: ArrayBuffer;
  quality: number;
  /** Bytes of blank JPEG comment added to reach the minimum size (pixels untouched). */
  padded: number;
  /** 'ok' | 'too-big' (even quality 10 is over the max) */
  status: 'ok' | 'too-big';
}

/**
 * Grow a JPEG to `target` bytes with blank COM (comment) segments right after
 * SOI. Every decoder skips them, so the image is bit-for-bit the same; it only
 * satisfies portals that reject files under a minimum size.
 */
function padJpeg(buf: ArrayBuffer, target: number): ArrayBuffer {
  const src = new Uint8Array(buf);
  let need = target - src.length;
  if (need <= 0) return buf;
  const segs: Uint8Array[] = [];
  while (need > 0) {
    // A segment is FF FE + 2 length bytes + payload; length counts itself, max 65535.
    const payload = Math.max(1, Math.min(65533, need - 4));
    const seg = new Uint8Array(4 + payload).fill(0x20);
    seg[0] = 0xff;
    seg[1] = 0xfe;
    seg[2] = ((payload + 2) >> 8) & 0xff;
    seg[3] = (payload + 2) & 0xff;
    segs.push(seg);
    need -= seg.length;
  }
  const total = src.length + segs.reduce((s, x) => s + x.length, 0);
  const out = new Uint8Array(total);
  out.set(src.subarray(0, 2), 0);
  let o = 2;
  for (const s of segs) {
    out.set(s, o);
    o += s.length;
  }
  out.set(src.subarray(2), o);
  return out.buffer;
}

const api = {
  /**
   * JPEG that lands inside [minBytes, maxBytes] at a fixed pixel size (exam
   * forms): highest quality under the max; if even quality 100 is under the
   * min, pad with blank comment bytes. Never rescales — dimensions are part of the spec.
   */
  async encodeInRange(img: ImageData, minBytes: number, maxBytes: number): Promise<RangeResult> {
    let lo = 10;
    let hi = 100;
    let found: ArrayBuffer | null = null;
    let foundQ = 0;
    while (lo <= hi) {
      const q = Math.round((lo + hi) / 2);
      const buf = await encodeRaw(img, 'jpeg', q);
      if (buf.byteLength <= maxBytes) {
        found = buf;
        foundQ = q;
        lo = q + 1;
      } else hi = q - 1;
    }
    let result: RangeResult;
    if (!found) {
      const buf = await encodeRaw(img, 'jpeg', 10);
      result = { buffer: buf, quality: 10, padded: 0, status: 'too-big' };
    } else if (found.byteLength < minBytes) {
      // Aim a little above the minimum, but never past the maximum.
      const target = Math.min(maxBytes, minBytes + Math.min(512, Math.floor((maxBytes - minBytes) / 4)));
      const padded = padJpeg(found, target);
      result = { buffer: padded, quality: foundQ, padded: padded.byteLength - found.byteLength, status: 'ok' };
    } else {
      result = { buffer: found, quality: foundQ, padded: 0, status: 'ok' };
    }
    return Comlink.transfer(result, [result.buffer]);
  },

  async encode(img: ImageData, format: OutFormat, quality: number): Promise<ArrayBuffer> {
    const buf = await encodeRaw(img, format, quality);
    return Comlink.transfer(buf, [buf]);
  },

  /**
   * Highest quality that fits under `targetBytes`. Binary search over quality
   * (7 encodes max); if quality 30 still doesn't fit, scale down and retry.
   * PNG is lossless, so for PNG only the scaling step applies.
   */
  async compressToSize(img: ImageData, format: OutFormat, targetBytes: number): Promise<SizedResult> {
    const MIN_Q = 30;
    let current = img;
    let best: SizedResult | null = null;

    for (let attempt = 0; attempt < 8; attempt++) {
      if (format === 'png') {
        const buf = await encodeRaw(current, 'png', 100);
        if (buf.byteLength <= targetBytes) {
          best = { buffer: buf, quality: 100, width: current.width, height: current.height, hitTarget: true };
          break;
        }
      } else {
        let lo = MIN_Q;
        let hi = 95;
        let found: ArrayBuffer | null = null;
        let foundQ = 0;
        while (lo <= hi) {
          const q = Math.round((lo + hi) / 2);
          const buf = await encodeRaw(current, format, q);
          if (buf.byteLength <= targetBytes) {
            found = buf;
            foundQ = q;
            lo = q + 1;
          } else hi = q - 1;
        }
        if (found) {
          best = { buffer: found, quality: foundQ, width: current.width, height: current.height, hitTarget: true };
          break;
        }
      }
      // Too big even at minimum quality: shrink by the square root of the overshoot (+10% margin).
      const probe = await encodeRaw(current, format, format === 'png' ? 100 : MIN_Q);
      const factor = Math.min(0.9, Math.sqrt(targetBytes / probe.byteLength) * 0.95);
      if (current.width * factor < 16 || current.height * factor < 16) {
        best = { buffer: probe, quality: MIN_Q, width: current.width, height: current.height, hitTarget: false };
        break;
      }
      current = scaleImageData(current, factor);
    }

    if (!best) {
      const buf = await encodeRaw(current, format, MIN_Q);
      best = { buffer: buf, quality: MIN_Q, width: current.width, height: current.height, hitTarget: buf.byteLength <= targetBytes };
    }
    return Comlink.transfer(best, [best.buffer]);
  },
};

export type ImageWorkerApi = typeof api;
Comlink.expose(api);
