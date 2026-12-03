import { zipSync } from 'fflate';

export type OutFormat = 'jpeg' | 'webp' | 'avif' | 'png';

export const FORMAT_MIME: Record<OutFormat, string> = {
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  avif: 'image/avif',
  png: 'image/png',
};

export const FORMAT_EXT: Record<OutFormat, string> = { jpeg: 'jpg', webp: 'webp', avif: 'avif', png: 'png' };

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

export function baseName(name: string): string {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(0, i) : name;
}

export function withExt(name: string, ext: string, suffix = ''): string {
  return `${baseName(name)}${suffix}.${ext}`;
}

/** Maps a source MIME type to the closest output format we can encode. */
export function formatFromMime(mime: string): OutFormat {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  if (mime === 'image/avif') return 'avif';
  return 'jpeg';
}

/**
 * Detect the real type from magic bytes. Browsers report HEIC as "" on most
 * platforms and extensions lie, so never trust `file.type` alone.
 */
export async function sniffType(file: Blob): Promise<string> {
  const b = new Uint8Array(await file.slice(0, 32).arrayBuffer());
  const ascii = (s: number, e: number) => String.fromCharCode(...b.slice(s, e));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && ascii(1, 4) === 'PNG') return 'image/png';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  if (ascii(0, 3) === 'GIF') return 'image/gif';
  if (b[0] === 0x42 && b[1] === 0x4d) return 'image/bmp';
  if (ascii(0, 4) === '%PDF') return 'application/pdf';
  if (ascii(4, 8) === 'ftyp') {
    const brand = ascii(8, 12);
    if (brand === 'avif' || brand === 'avis') return 'image/avif';
    if (['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1'].includes(brand)) return 'image/heic';
    return 'video/mp4';
  }
  return file.type || 'application/octet-stream';
}

/** Returns the file with a corrected `type` when the browser got it wrong. */
export async function normalizeFile(file: File): Promise<File> {
  const real = await sniffType(file);
  if (real === file.type) return file;
  return new File([file], file.name, { type: real, lastModified: file.lastModified });
}

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Zip outputs; images are already compressed so store them uncompressed (level 0). */
export async function downloadZip(files: { name: string; blob: Blob }[], zipName: string) {
  const entries: Record<string, [Uint8Array, { level: 0 }]> = {};
  const used = new Set<string>();
  for (const f of files) {
    let name = f.name;
    for (let n = 2; used.has(name); n++) name = `${baseName(f.name)} (${n}).${f.name.split('.').pop()}`;
    used.add(name);
    entries[name] = [new Uint8Array(await f.blob.arrayBuffer()), { level: 0 }];
  }
  const out = zipSync(entries);
  downloadBlob(new Blob([out as BlobPart], { type: 'application/zip' }), zipName);
}
