// 1. Remove onnxruntime-web binaries Vite copies into the build. transformers.js
//    never requests them: it loads the ORT runtime from jsDelivr (pinned to its
//    own version) and caches it. The threaded build is ~27 MB, over the limit below.
// 2. Fail the build if any file exceeds Cloudflare Pages' 25 MiB per-file limit,
//    so a deploy can't break silently.
import { readdirSync, statSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const DIST = 'dist';
const LIMIT = 25 * 1024 * 1024;

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

let removed = 0;
for (const file of walk(join(DIST, '_astro'))) {
  if (/\/ort-wasm[^/]*\.wasm$/.test(file)) {
    removed += statSync(file).size;
    rmSync(file);
  }
}
console.log(`postbuild: removed ${(removed / 1048576).toFixed(1)} MB of unused ORT binaries`);

const tooBig = walk(DIST).filter((f) => statSync(f).size > LIMIT);
if (tooBig.length) {
  console.error('postbuild: files over the 25 MiB Cloudflare Pages limit:\n  ' + tooBig.join('\n  '));
  console.error('Host them on R2 (or a CDN) instead of bundling them.');
  process.exit(1);
}
console.log('postbuild: all files under 25 MiB');
