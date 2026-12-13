import { useEffect, useMemo, useRef, useState } from 'react';

interface Item {
  id: string;
  slug: string;
  name: string;
  summary: string;
  keywords: string[];
}

/** Tiny fuzzy scorer: every query word must appear somewhere; name hits rank higher. */
function score(item: Item, q: string): number {
  if (!q) return 1;
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const name = item.name.toLowerCase();
  const hay = `${name} ${item.summary} ${item.keywords.join(' ')}`.toLowerCase();
  let s = 0;
  for (const w of words) {
    if (!hay.includes(w)) return 0;
    s += name.includes(w) ? (name.startsWith(w) ? 4 : 3) : 1;
  }
  return s;
}

export default function CommandPalette({ tools }: { tools: Item[] }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const results = useMemo(
    () =>
      tools
        .map((t) => ({ t, s: score(t, q) }))
        .filter((r) => r.s > 0)
        .sort((a, b) => b.s - a.s)
        .map((r) => r.t),
    [q, tools],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((o) => !o);
      }
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!open) return;
    setQ('');
    setSel(0);
    inputRef.current?.focus();
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  const go = (it?: Item) => it && (window.location.href = `/${it.slug}`);

  return (
    <div ref={rootRef} className="relative">
      <button
        className="btn py-1.5 text-muted"
        onClick={() => setOpen((o) => !o)}
        aria-label="Search tools"
        aria-expanded={open}
        aria-controls="palette-panel"
      >
        <span>Search tools</span>
        <kbd className="hidden rounded border border-line px-1.5 font-mono text-[10px] sm:inline">Ctrl K</kbd>
      </button>
      {/* Always mounted so it animates both ways. Visibility flips instantly on open (so the input can take focus)
          and only after the fade on close; `inert` keeps it out of the tab order while closed. */}
      <div
        id="palette-panel"
        role="dialog"
        aria-label="Search tools"
        inert={!open}
        className={`panel absolute right-0 top-full z-50 mt-2 w-[min(32rem,calc(100vw-2.5rem))] origin-top-right overflow-hidden shadow-2xl duration-200 ease-out motion-reduce:transition-none ${
          open
            ? 'visible translate-y-0 scale-100 opacity-100 transition-[opacity,transform]'
            : 'invisible -translate-y-1.5 scale-[0.97] opacity-0 transition-[opacity,transform,visibility]'
        }`}
      >
        <input
          ref={inputRef}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setSel(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setSel((s) => Math.min(results.length - 1, s + 1));
            }
            if (e.key === 'ArrowUp') {
              e.preventDefault();
              setSel((s) => Math.max(0, s - 1));
            }
            if (e.key === 'Enter') go(results[sel]);
          }}
          placeholder="What do you need? e.g. “heic to jpg”, “50kb”"
          className="w-full border-b border-line bg-transparent px-4 py-3.5 text-base outline-none"
          role="combobox"
          aria-expanded={open}
          aria-controls="palette-list"
        />
        <ul id="palette-list" role="listbox" className="max-h-[min(20rem,60dvh)] overflow-y-auto p-1.5">
          {results.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted">No tool matches — yet.</li>}
          {results.map((t, i) => (
            <li
              key={t.id}
              role="option"
              aria-selected={i === sel}
              onMouseEnter={() => setSel(i)}
              onClick={() => go(t)}
              className={`cursor-pointer rounded-lg px-3 py-2.5 ${i === sel ? 'bg-paper' : ''}`}
            >
              <p className="text-sm font-medium">{t.name}</p>
              <p className="text-xs text-muted">{t.summary}</p>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
