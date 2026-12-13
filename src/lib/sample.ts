/**
 * Demo photo for the "try a sample" button, drawn locally. Gradients and grain
 * make it compress like a real photo, so the savings shown are realistic.
 */
export async function makeSampleImage(): Promise<File> {
  const W = 1600;
  const H = 1066;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;

  const sky = g.createLinearGradient(0, 0, 0, H * 0.7);
  sky.addColorStop(0, '#1d2b64');
  sky.addColorStop(0.55, '#f8786b');
  sky.addColorStop(1, '#ffd29a');
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);

  const sun = g.createRadialGradient(W * 0.68, H * 0.52, 10, W * 0.68, H * 0.52, 260);
  sun.addColorStop(0, 'rgba(255,246,214,1)');
  sun.addColorStop(0.25, 'rgba(255,214,150,0.9)');
  sun.addColorStop(1, 'rgba(255,180,120,0)');
  g.fillStyle = sun;
  g.fillRect(0, 0, W, H);

  const ridges: [string, number, number, number][] = [
    ['#7b4a7a', 0.56, 90, 0.004],
    ['#4b2f5c', 0.64, 70, 0.007],
    ['#2a1d3d', 0.74, 55, 0.011],
    ['#140f22', 0.86, 35, 0.017],
  ];
  ridges.forEach(([color, base, amp, freq], i) => {
    g.beginPath();
    g.moveTo(0, H);
    for (let x = 0; x <= W; x += 8) {
      const y = H * base - Math.sin(x * freq + i * 2) * amp - Math.sin(x * freq * 2.7 + i) * amp * 0.35;
      g.lineTo(x, y);
    }
    g.lineTo(W, H);
    g.closePath();
    g.fillStyle = color;
    g.fill();
  });

  const img = g.getImageData(0, 0, W, H);
  const d = img.data;
  let seed = 7;
  for (let i = 0; i < d.length; i += 4) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const n = ((seed >>> 24) - 128) / 10;
    d[i] += n;
    d[i + 1] += n;
    d[i + 2] += n;
  }
  g.putImageData(img, 0, 0);

  const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Could not create sample.'))), 'image/png'));
  return new File([blob], 'sample-sunset.png', { type: 'image/png', lastModified: Date.now() });
}
