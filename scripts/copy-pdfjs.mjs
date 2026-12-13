// pdf.js needs data files at runtime: CMaps (CJK/Indic text encodings), the 14
// standard fonts (for PDFs that don't embed them), and WASM image decoders
// (JPEG 2000, colour profiles). Serve them from our own origin - loading them
// from a CDN would be a third-party request on every PDF page.
// Runs before dev and build; output is gitignored.
import { cpSync, existsSync, rmSync } from 'node:fs';

const SRC = 'node_modules/pdfjs-dist';
const DEST = 'public/pdfjs';
if (existsSync(DEST)) rmSync(DEST, { recursive: true });
for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) cpSync(`${SRC}/${dir}`, `${DEST}/${dir}`, { recursive: true });
console.log('copy-pdfjs: pdf.js data files copied to', DEST);
