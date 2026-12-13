// Performance budget: the JavaScript a page needs before it is interactive.
//
// For every built HTML page, start from the scripts the HTML references
// (island components, renderers, <script src>, modulepreload), follow their
// *static* imports through the chunk graph, and sum the gzipped size. Dynamic
// import() targets are excluded on purpose: tool code, WASM codecs and the AI
// model load on demand, and that lazy split is what this guard protects.
//
// Fails the build when any page goes over BUDGET_KB, and prints the top pages
// so a regression is easy to trace. Run alone with `node scripts/perf-budget.mjs`.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const DIST = 'dist';
export const BUDGET_KB = Number(process.env.JS_BUDGET_KB ?? 100);

const ENTRY_RE = /(?:src|href|component-url|renderer-url|before-hydration-url)="(\/_astro\/[^"]+\.js)"/g;
// Static imports only: `import x from "./a.js"`, `import "./a.js"`, `export … from "./a.js"`.
// Minified output looks like `import{a as b}from"./x.js"`; `import("./x.js")` never matches (the paren).
const STATIC_IMPORT_RE = /\b(?:import|export)\s*(?:[\w$\s{},*]*?from\s*)?["'](\.{1,2}\/[^"']+\.js)["']/g;

const gzCache = new Map();
const gz = (file) => {
  if (!gzCache.has(file)) gzCache.set(file, gzipSync(readFileSync(file)).length);
  return gzCache.get(file);
};

function staticGraph(entries) {
  const seen = new Set();
  const stack = [...entries];
  while (stack.length) {
    const file = stack.pop();
    if (seen.has(file) || !existsSync(file)) continue;
    seen.add(file);
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(STATIC_IMPORT_RE)) stack.push(resolve(dirname(file), m[1]));
  }
  return seen;
}

export function measure() {
  return readdirSync(DIST)
    .filter((f) => f.endsWith('.html'))
    .map((page) => {
      const html = readFileSync(join(DIST, page), 'utf8');
      const entries = [...html.matchAll(ENTRY_RE)].map((m) => resolve(DIST, '.' + m[1]));
      const files = staticGraph(entries);
      const bytes = [...files].reduce((sum, f) => sum + gz(f), 0);
      return { page, kb: bytes / 1024, chunks: files.size };
    })
    .sort((a, b) => b.kb - a.kb);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const rows = measure();
  console.log(`perf-budget: initial JS per page (gzip), budget ${BUDGET_KB} KB`);
  for (const r of rows.slice(0, 8)) console.log(`  ${r.kb.toFixed(1).padStart(6)} KB  ${String(r.chunks).padStart(2)} chunks  ${r.page}`);
  const over = rows.filter((r) => r.kb > BUDGET_KB);
  if (over.length) {
    console.error(`perf-budget: ${over.length} page(s) over ${BUDGET_KB} KB:\n  ` + over.map((r) => `${r.page} ${r.kb.toFixed(1)} KB`).join('\n  '));
    console.error('Move the new dependency behind a dynamic import(), or raise JS_BUDGET_KB with a reason in the PR.');
    process.exit(1);
  }
  console.log(`perf-budget: all ${rows.length} pages within budget`);
}
