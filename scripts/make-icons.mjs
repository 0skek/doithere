// Renders the PNG app icons from the SVG mark. Run once after changing favicon.svg:
//   node scripts/make-icons.mjs
// Outputs are committed to public/ (they're tiny), so builds don't depend on sharp.
import sharp from 'sharp';
import { writeFileSync } from 'node:fs';

const mark = (size, { bleed }) => {
  // Maskable icons get cropped to a circle/squircle by the launcher: full-bleed
  // background, glyph inside the central 80% safe zone.
  const rx = bleed ? 0 : 14;
  const fs = bleed ? 22 : 28;
  const y = bleed ? 40 : 42;
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64">` +
      `<rect width="64" height="64" rx="${rx}" fill="#16150f"/>` +
      `<text x="32" y="${y}" text-anchor="middle" font-family="DejaVu Sans Mono,Menlo,monospace" font-size="${fs}" font-weight="700" fill="#f3f1ea">[]</text>` +
      `</svg>`,
  );
};

const out = [
  ['public/icon-192.png', 192, false],
  ['public/icon-512.png', 512, false],
  ['public/icon-maskable-512.png', 512, true],
  ['public/apple-touch-icon.png', 180, true], // iOS rounds corners itself
];
for (const [file, size, bleed] of out) {
  writeFileSync(file, await sharp(mark(size, { bleed })).png({ compressionLevel: 9 }).toBuffer());
  console.log('wrote', file);
}
