/// <reference lib="webworker" />
import * as Comlink from 'comlink';
import { env, pipeline, RawImage } from '@huggingface/transformers';

// Models come from the Hugging Face CDN by default. To self-host on R2, set
// PUBLIC_MODEL_HOST (e.g. https://models.yourdomain.com/) and mirror both repos
// at the pinned revisions below.
const host = import.meta.env.PUBLIC_MODEL_HOST as string | undefined;
if (host) env.remoteHost = host;
env.allowLocalModels = false;
env.useBrowserCache = true; // Cache API: download once, then offline

export type Quality = 'best' | 'light';
export type Backend = 'webgpu' | 'wasm';
export interface LoadProgress {
  file: string;
  loaded: number;
  total: number;
}

/**
 * best  - BiRefNet-lite re-exported at 512x512 (MIT). General-purpose: people,
 *         animals, products, blurry photos. Chosen over the official 1024 export,
 *         which runs out of WASM memory in browsers (std::bad_alloc, tested).
 * light - MODNet (Apache-2.0). Portrait matting only: fails on animals/objects
 *         and erases blurry subjects, but small. The 8-bit build was tested and
 *         leaves smears, so CPU gets fp32.
 * Revisions are pinned: the best model lives in an individual's repo.
 */
const MODELS = {
  best: { id: 'studioludens/birefnet-lite-512', revision: '962e67969ec6acec9c19fab76acee4f5e22e990c', dtype: { webgpu: 'fp16', wasm: 'fp16' } },
  light: { id: 'Xenova/modnet', revision: 'fa2fa546052fba4c08921230a26cc69a333fca12', dtype: { webgpu: 'fp16', wasm: 'fp32' } },
} as const;

type Segmenter = ((img: RawImage) => Promise<RawImage>) & { dispose?: () => Promise<void> };
let segmenter: Segmenter | null = null;
let loaded: { quality: Quality; backend: Backend } | null = null;

async function hasWebGPU(): Promise<boolean> {
  try {
    const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
    return !!(gpu && (await gpu.requestAdapter()));
  } catch {
    return false;
  }
}

async function create(quality: Quality, device: Backend, progress_callback: (e: unknown) => void) {
  const m = MODELS[quality];
  return (await pipeline('background-removal', m.id, { revision: m.revision, device, dtype: m.dtype[device], progress_callback })) as unknown as Segmenter;
}

const api = {
  async load(quality: Quality, onProgress: (p: LoadProgress) => void): Promise<Backend> {
    if (segmenter && loaded?.quality === quality) return loaded.backend;
    // Switching models: free the old session first - two at once can exhaust memory on phones.
    await segmenter?.dispose?.().catch(() => {});
    segmenter = null;
    loaded = null;

    const progress_callback = (e: unknown) => {
      const p = e as { status: string; file?: string; loaded?: number; total?: number };
      if (p.status === 'progress' && p.file && p.total) onProgress({ file: p.file, loaded: p.loaded ?? 0, total: p.total });
    };
    if (await hasWebGPU()) {
      try {
        segmenter = await create(quality, 'webgpu', progress_callback);
        loaded = { quality, backend: 'webgpu' };
        return 'webgpu';
      } catch (e) {
        console.warn('WebGPU failed, falling back to WASM', e);
      }
    }
    segmenter = await create(quality, 'wasm', progress_callback);
    loaded = { quality, backend: 'wasm' };
    return 'wasm';
  },

  /** Returns RGBA pixels with the background made transparent, at the input's full resolution. */
  async remove(img: ImageData): Promise<ImageData> {
    if (!segmenter) throw new Error('Model not loaded');
    const raw = new RawImage(img.data, img.width, img.height, 4);
    const out = await segmenter(raw);
    const rgba = out.channels === 4 ? out : out.rgba();
    const result = new ImageData(new Uint8ClampedArray(rgba.data), rgba.width, rgba.height);
    return Comlink.transfer(result, [result.data.buffer]);
  },
};

export type BgWorkerApi = typeof api;
Comlink.expose(api);
