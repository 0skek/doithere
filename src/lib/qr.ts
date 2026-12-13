/** QR drawing shared by the UPI and general QR tools. Encoding comes from uqr. */

/** QR modules -> crisp SVG path (one rect per dark run per row). */
export function qrSvg(data: boolean[][], quiet = 4, fg = '#000', bg = '#fff') {
  const n = data.length;
  const size = n + quiet * 2;
  let d = '';
  data.forEach((row, y) => {
    let x = 0;
    while (x < n) {
      if (!row[x]) {
        x++;
        continue;
      }
      const s = x;
      while (x < n && row[x]) x++;
      d += `M${s + quiet} ${y + quiet}h${x - s}v1h${s - x}z`;
    }
  });
  const back = bg === 'transparent' ? '' : `<rect width="${size}" height="${size}" fill="${bg}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges">${back}<path d="${d}" fill="${fg}"/></svg>`;
}

export function drawQr(ctx: CanvasRenderingContext2D, data: boolean[][], x: number, y: number, size: number, fg = '#000') {
  const n = data.length;
  const m = size / n;
  ctx.fillStyle = fg;
  data.forEach((row, r) =>
    row.forEach((on, c) => {
      // Snap to whole pixels so neighbouring modules don't leave hairline gaps.
      if (on) ctx.fillRect(Math.floor(x + c * m), Math.floor(y + r * m), Math.ceil(m), Math.ceil(m));
    }),
  );
}

/** WCAG relative luminance of a #rrggbb colour. */
export function luminance(hex: string) {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
}

export const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
