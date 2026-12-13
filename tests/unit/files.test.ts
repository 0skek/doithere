import { describe, expect, it } from 'vitest';
import { baseName, formatBytes, formatFromMime, sniffType, withExt } from '../../src/lib/files';

const blob = (bytes: number[] | string, type = '') =>
  new Blob([typeof bytes === 'string' ? new TextEncoder().encode(bytes) : new Uint8Array(bytes)], { type });

describe('sniffType (magic bytes beat file.type)', () => {
  it.each([
    ['JPEG', [0xff, 0xd8, 0xff, 0xe0], 'image/jpeg'],
    ['PNG', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a], 'image/png'],
    ['GIF', 'GIF89a', 'image/gif'],
    ['BMP', [0x42, 0x4d, 0, 0], 'image/bmp'],
    ['PDF', '%PDF-1.7', 'application/pdf'],
    ['WebP', 'RIFF\0\0\0\0WEBPVP8 ', 'image/webp'],
    ['AVIF', '\0\0\0\x1cftypavif', 'image/avif'],
    ['HEIC', '\0\0\0\x18ftypheic', 'image/heic'],
    ['HEIF mif1', '\0\0\0\x18ftypmif1', 'image/heic'],
  ])('detects %s', async (_, bytes, want) => {
    expect(await sniffType(blob(bytes))).toBe(want);
  });

  it('ignores a lying extension/MIME', async () => {
    expect(await sniffType(blob([0x89, 0x50, 0x4e, 0x47], 'image/jpeg'))).toBe('image/png');
  });

  it('falls back to the browser type, then octet-stream', async () => {
    expect(await sniffType(blob('hello', 'text/plain'))).toBe('text/plain');
    expect(await sniffType(blob('hello'))).toBe('application/octet-stream');
  });
});

describe('file name helpers', () => {
  it('keeps dotfiles and inner dots sane', () => {
    expect(baseName('photo.final.jpg')).toBe('photo.final');
    expect(baseName('.env')).toBe('.env');
    expect(withExt('scan.HEIC', 'jpg', '-small')).toBe('scan-small.jpg');
  });

  it('formats bytes at each scale', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(50 * 1024)).toBe('50 KB');
    expect(formatBytes(3 * 1024 * 1024)).toBe('3.00 MB');
  });

  it('maps unknown sources to JPEG output', () => {
    expect(formatFromMime('image/png')).toBe('png');
    expect(formatFromMime('image/heic')).toBe('jpeg');
  });
});
