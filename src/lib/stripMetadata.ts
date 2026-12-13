/**
 * Lossless metadata removal by cutting container segments - the pixel data
 * is never decoded or re-encoded.
 */

/** JPEG: drop APP1-APP15 (EXIF, XMP, IPTC, ...) and COM. Keeps APP0 (JFIF) and, optionally, APP2 ICC profiles. */
export function stripJpeg(buf: ArrayBuffer, keepIcc = true): Uint8Array {
  const src = new Uint8Array(buf);
  if (src[0] !== 0xff || src[1] !== 0xd8) throw new Error('Not a JPEG');
  const out: Uint8Array[] = [src.subarray(0, 2)];
  let i = 2;
  while (i < src.length) {
    if (src[i] !== 0xff) throw new Error('Corrupt JPEG marker');
    const marker = src[i + 1];
    // Start of scan: everything after is entropy-coded image data; copy the rest verbatim.
    if (marker === 0xda) {
      out.push(src.subarray(i));
      break;
    }
    // Standalone markers have no length.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      out.push(src.subarray(i, i + 2));
      i += 2;
      continue;
    }
    const len = (src[i + 2] << 8) | src[i + 3];
    const seg = src.subarray(i, i + 2 + len);
    const isApp = marker >= 0xe1 && marker <= 0xef;
    const isIcc = marker === 0xe2 && String.fromCharCode(...seg.subarray(4, 15)) === 'ICC_PROFILE';
    const drop = marker === 0xfe || (isApp && !(keepIcc && isIcc));
    if (!drop) out.push(seg);
    i += 2 + len;
  }
  return concat(out);
}

/** PNG: drop text, time and EXIF chunks. Colour chunks (iCCP, sRGB, gAMA) stay so colours don't shift. */
export function stripPng(buf: ArrayBuffer): Uint8Array {
  const src = new Uint8Array(buf);
  const view = new DataView(buf);
  const DROP = new Set(['tEXt', 'iTXt', 'zTXt', 'eXIf', 'tIME']);
  const out: Uint8Array[] = [src.subarray(0, 8)];
  let i = 8;
  while (i < src.length) {
    const len = view.getUint32(i);
    const type = String.fromCharCode(...src.subarray(i + 4, i + 8));
    const end = i + 12 + len;
    if (!DROP.has(type)) out.push(src.subarray(i, end));
    i = end;
    if (type === 'IEND') break;
  }
  return concat(out);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
