/**
 * Document-scan geometry: find the page in a photo, then flatten it with a
 * perspective (homography) warp. Plain JS, no OpenCV: the detector works on a
 * ~320 px copy, so it is instant even on low-end phones.
 */

export type Pt = [number, number];
/** Corners in source pixels, clockwise from top-left. */
export type Quad = [Pt, Pt, Pt, Pt];

const lum = (d: Uint8ClampedArray, i: number) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];

function otsu(hist: Uint32Array, total: number) {
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let t = 127;
  for (let i = 0; i < 256; i++) {
    wB += hist[i];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += i * hist[i];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) {
      best = between;
      t = i;
    }
  }
  return t;
}

export function defaultQuad(w: number, h: number, inset = 0.06): Quad {
  const x = w * inset;
  const y = h * inset;
  return [
    [x, y],
    [w - x, y],
    [w - x, h - y],
    [x, h - y],
  ];
}

/**
 * Guess the page: paper is usually brighter than what it lies on. Threshold
 * (Otsu), keep the largest bright blob, and take its extreme corners.
 * Falls back to a slightly inset full frame when nothing page-like is found.
 */
export function detectQuad(src: CanvasImageSource & { width: number; height: number }): Quad {
  const W0 = src.width;
  const H0 = src.height;
  const k = Math.min(1, 320 / Math.max(W0, H0));
  const w = Math.max(8, Math.round(W0 * k));
  const h = Math.max(8, Math.round(H0 * k));
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.filter = 'blur(2px)';
  g.drawImage(src, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;

  const hist = new Uint32Array(256);
  const lumas = new Uint8Array(w * h);
  for (let p = 0, i = 0; p < lumas.length; p++, i += 4) {
    lumas[p] = lum(d, i);
    hist[lumas[p]]++;
  }
  const t = otsu(hist, w * h);

  // Largest 4-connected bright component.
  const label = new Int32Array(w * h).fill(-1);
  const stack = new Int32Array(w * h);
  let bestSize = 0;
  let bestId = -1;
  let id = 0;
  for (let p = 0; p < lumas.length; p++) {
    if (label[p] !== -1 || lumas[p] <= t) continue;
    let top = 0;
    stack[top++] = p;
    label[p] = id;
    let size = 0;
    while (top) {
      const q = stack[--top];
      size++;
      const x = q % w;
      const nb = [x > 0 ? q - 1 : -1, x < w - 1 ? q + 1 : -1, q - w, q + w];
      for (const n of nb) {
        if (n < 0 || n >= lumas.length || label[n] !== -1 || lumas[n] <= t) continue;
        label[n] = id;
        stack[top++] = n;
      }
    }
    if (size > bestSize) {
      bestSize = size;
      bestId = id;
    }
    id++;
  }

  const frac = bestSize / (w * h);
  if (bestId < 0 || frac < 0.12 || frac > 0.97) return defaultQuad(W0, H0);

  let tl: Pt = [0, 0], tr: Pt = [0, 0], br: Pt = [0, 0], bl: Pt = [0, 0];
  let mTl = Infinity, mBr = -Infinity, mTr = -Infinity, mBl = Infinity;
  for (let p = 0; p < label.length; p++) {
    if (label[p] !== bestId) continue;
    const x = p % w;
    const y = (p - x) / w;
    if (x + y < mTl) {
      mTl = x + y;
      tl = [x, y];
    }
    if (x + y > mBr) {
      mBr = x + y;
      br = [x, y];
    }
    if (x - y > mTr) {
      mTr = x - y;
      tr = [x, y];
    }
    if (x - y < mBl) {
      mBl = x - y;
      bl = [x, y];
    }
  }
  const s = (p: Pt): Pt => [Math.max(0, Math.min(W0, (p[0] + 0.5) / k)), Math.max(0, Math.min(H0, (p[1] + 0.5) / k))];
  const q: Quad = [s(tl), s(tr), s(br), s(bl)];
  // A degenerate (near-flat) shape means the blob wasn't a page.
  return quadArea(q) < W0 * H0 * 0.1 ? defaultQuad(W0, H0) : q;
}

export function quadArea(q: Quad) {
  let a = 0;
  for (let i = 0; i < 4; i++) {
    const [x1, y1] = q[i];
    const [x2, y2] = q[(i + 1) % 4];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
}

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Output size for a quad; snaps to the A4 ratio when it's close (perspective skews it slightly). */
export function outputSize(q: Quad, maxSide: number) {
  let w = Math.max(dist(q[0], q[1]), dist(q[3], q[2]));
  let h = Math.max(dist(q[0], q[3]), dist(q[1], q[2]));
  const A4 = Math.SQRT2;
  const r = Math.max(w, h) / Math.min(w, h);
  if (Math.abs(r - A4) < 0.1) {
    if (h >= w) h = w * A4;
    else w = h * A4;
  }
  const k = Math.min(1, maxSide / Math.max(w, h));
  return { w: Math.max(16, Math.round(w * k)), h: Math.max(16, Math.round(h * k)) };
}

/** Solve the 3x3 homography that maps the unit rectangle (wxh) onto the quad. */
function homography(w: number, h: number, q: Quad) {
  const src: Pt[] = [
    [0, 0],
    [w, 0],
    [w, h],
    [0, h],
  ];
  // 8 unknowns (h33 = 1): standard DLT rows.
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i];
    const [u, v] = q[i];
    A.push([x, y, 1, 0, 0, 0, -x * u, -y * u]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -x * v, -y * v]);
    b.push(v);
  }
  // Gaussian elimination with partial pivoting.
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    [b[c], b[p]] = [b[p], b[c]];
    for (let r = c + 1; r < 8; r++) {
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  const x: number[] = Array(8).fill(0);
  for (let r = 7; r >= 0; r--) {
    let s = b[r];
    for (let k = r + 1; k < 8; k++) s -= A[r][k] * x[k];
    x[r] = s / A[r][r];
  }
  return [...x, 1];
}

/**
 * Flatten the quad from `src` into a wxh rectangle (bilinear sampling).
 * The source is first drawn at just enough resolution for the output, so a
 * 48 MP photo never becomes a 190 MB pixel buffer.
 */
export function warp(src: CanvasImageSource & { width: number; height: number }, quad: Quad, maxSide: number): ImageData {
  const { w, h } = outputSize(quad, maxSide);
  const edge = Math.max(...[0, 1, 2, 3].map((i) => dist(quad[i], quad[(i + 1) % 4])));
  const k = Math.min(1, (Math.max(w, h) * 1.25) / edge);
  const sw = Math.max(1, Math.round(src.width * k));
  const sh = Math.max(1, Math.round(src.height * k));
  const sc = new OffscreenCanvas(sw, sh);
  const sg = sc.getContext('2d', { willReadFrequently: true })!;
  sg.imageSmoothingQuality = 'high';
  sg.drawImage(src, 0, 0, sw, sh);
  const s = sg.getImageData(0, 0, sw, sh).data;
  const q = quad.map(([x, y]) => [x * k, y * k]) as Quad;
  const H = homography(w, h, q);

  const out = new ImageData(w, h);
  const o = out.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const cx = x + 0.5;
      const cy = y + 0.5;
      const z = H[6] * cx + H[7] * cy + H[8];
      let u = (H[0] * cx + H[1] * cy + H[2]) / z - 0.5;
      let v = (H[3] * cx + H[4] * cy + H[5]) / z - 0.5;
      u = Math.max(0, Math.min(sw - 1.001, u));
      v = Math.max(0, Math.min(sh - 1.001, v));
      const x0 = u | 0;
      const y0 = v | 0;
      const fx = u - x0;
      const fy = v - y0;
      const i00 = (y0 * sw + x0) * 4;
      const i10 = i00 + 4;
      const i01 = i00 + sw * 4;
      const i11 = i01 + 4;
      const j = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        const top = s[i00 + c] + (s[i10 + c] - s[i00 + c]) * fx;
        const bot = s[i01 + c] + (s[i11 + c] - s[i01 + c]) * fx;
        o[j + c] = top + (bot - top) * fy;
      }
      o[j + 3] = 255;
    }
  }
  return out;
}

/** Rotate the page 90° clockwise by rotating which corner counts as top-left. */
export const rotateQuad = (q: Quad): Quad => [q[3], q[0], q[1], q[2]];
