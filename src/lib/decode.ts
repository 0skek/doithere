/**
 * Decode any supported image File into pixels. HEIC goes through a lazily
 * loaded libheif WASM build; everything else uses the browser's decoder.
 * `imageOrientation: 'from-image'` bakes EXIF rotation into the pixels.
 */
export async function decodeToBitmap(file: Blob): Promise<ImageBitmap> {
  if (file.type === 'image/heic' || file.type === 'image/heif') {
    const { heicTo } = await import('heic-to');
    return heicTo({ blob: file, type: 'bitmap', options: { imageOrientation: 'from-image' } });
  }
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('This browser could not decode the image. It may be corrupted or an unsupported format.');
  }
}

export function bitmapToImageData(bmp: ImageBitmap | HTMLCanvasElement | OffscreenCanvas, w?: number, h?: number): ImageData {
  const width = w ?? bmp.width;
  const height = h ?? bmp.height;
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp as CanvasImageSource, 0, 0, width, height);
  return ctx.getImageData(0, 0, width, height);
}

export async function decodeToImageData(file: Blob): Promise<ImageData> {
  const bmp = await decodeToBitmap(file);
  try {
    return bitmapToImageData(bmp);
  } finally {
    bmp.close();
  }
}

/** Phones produce 48 MP images; guard memory before we allocate 190 MB of pixels. */
export const MAX_PIXELS = 50_000_000;

export function assertSize(w: number, h: number) {
  if (w * h > MAX_PIXELS) {
    throw new Error(`Image is ${w}×${h} (${Math.round((w * h) / 1e6)} MP). The limit is ${MAX_PIXELS / 1e6} MP to avoid crashing the tab.`);
  }
}
