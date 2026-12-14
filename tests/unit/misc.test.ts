import { describe, expect, it } from 'vitest';
import { byteWindow } from '../../src/lib/exam';
import { contrast } from '../../src/lib/qr';
import { runLimited } from '../../src/lib/imageClient';
import { isChunkLoadError } from '../../src/components/ToolErrorBoundary';

describe('byteWindow (portals disagree on 1 KB = 1000 or 1024)', () => {
  it('satisfies both readings', () => {
    const { min, max } = byteWindow(20, 50);
    expect(min).toBeGreaterThanOrEqual(20 * 1024);
    expect(max).toBeLessThanOrEqual(50 * 1000);
  });

  it('still leaves a window when the range is tight', () => {
    const { min, max } = byteWindow(49, 50);
    expect(min).toBeLessThan(max);
    expect(min).toBeGreaterThanOrEqual(49 * 1000);
  });
});

describe('WCAG contrast (QR colour warnings)', () => {
  it('matches the known black/white and equal-colour extremes', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#777777', '#777777')).toBe(1);
  });
});

describe('runLimited (batch concurrency)', () => {
  it('never runs more than the limit at once and processes every item', async () => {
    let running = 0;
    let peak = 0;
    const seen: number[] = [];
    await runLimited([...Array(20).keys()], 3, async (n) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, Math.random() * 5));
      seen.push(n);
      running--;
    });
    expect(peak).toBe(3);
    expect(seen.sort((a, b) => a - b)).toEqual([...Array(20).keys()]);
  });

  it('handles an empty list', async () => {
    await expect(runLimited([], 4, async () => {})).resolves.toBeUndefined();
  });
});

describe('isChunkLoadError (stale deploy detection)', () => {
  it('recognises each browser’s wording', () => {
    expect(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: /_astro/x.js'))).toBe(true);
    expect(isChunkLoadError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isChunkLoadError(new TypeError('error loading dynamically imported module'))).toBe(true);
    expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false);
  });
});

describe('canonicalPath (a canonical that redirects confuses search engines)', () => {
  it('drops the .html that build.format "file" adds', async () => {
    const { canonicalPath } = await import('../../src/site');
    expect(canonicalPath('/index.html')).toBe('/');
    expect(canonicalPath('/')).toBe('/');
    expect(canonicalPath('/compress-image.html')).toBe('/compress-image');
    expect(canonicalPath('/compress-image')).toBe('/compress-image');
    expect(canonicalPath('/ssc-cgl-photo-resize.html')).toBe('/ssc-cgl-photo-resize');
  });
});
