import * as Comlink from 'comlink';
import type { ImageWorkerApi } from '../workers/image.worker';
import type { OutFormat } from './files';

/**
 * A small pool of image workers. Batch jobs fan out across them; the pool size
 * follows the device so low-end phones don't run out of memory.
 */
type Remote = Comlink.Remote<ImageWorkerApi>;

let pool: Remote[] | null = null;
let next = 0;

function poolSize() {
  const cores = navigator.hardwareConcurrency || 2;
  const memGb = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4;
  return Math.max(1, Math.min(4, cores - 1, Math.floor(memGb / 2)));
}

function worker(): Remote {
  if (!pool) {
    pool = Array.from({ length: poolSize() }, () =>
      Comlink.wrap<ImageWorkerApi>(new Worker(new URL('../workers/image.worker.ts', import.meta.url), { type: 'module' })),
    );
  }
  const w = pool[next % pool.length];
  next++;
  return w;
}

/** ImageData is transferred (not copied) — don't use `img` after calling these. */
export function encodeImage(img: ImageData, format: OutFormat, quality: number) {
  return worker().encode(Comlink.transfer(img, [img.data.buffer]), format, quality);
}

export function compressToSize(img: ImageData, format: OutFormat, targetBytes: number) {
  return worker().compressToSize(Comlink.transfer(img, [img.data.buffer]), format, targetBytes);
}

export function encodeInRange(img: ImageData, minBytes: number, maxBytes: number) {
  return worker().encodeInRange(Comlink.transfer(img, [img.data.buffer]), minBytes, maxBytes);
}

/** Run async jobs with bounded concurrency. */
export async function runLimited<T>(items: T[], limit: number, fn: (item: T, i: number) => Promise<void>) {
  let i = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      await fn(items[idx], idx);
    }
  });
  await Promise.all(runners);
}

export const BATCH_CONCURRENCY = () => poolSize();
