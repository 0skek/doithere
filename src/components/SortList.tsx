import { useState, type ReactNode } from 'react';

export const move = <T,>(list: T[], from: number, to: number): T[] => {
  if (to < 0 || to >= list.length || from === to) return list;
  const next = list.slice();
  const [x] = next.splice(from, 1);
  next.splice(to, 0, x);
  return next;
};

/**
 * Ordered list of rows: drag to reorder on desktop, ↑/↓ buttons everywhere
 * (touch screens and keyboards can't rely on HTML5 drag and drop).
 */
export default function SortList<T extends { id: string }>({
  items,
  onChange,
  render,
  label,
}: {
  items: T[];
  onChange: (items: T[]) => void;
  render: (item: T, index: number) => ReactNode;
  /** Names a row for screen readers, e.g. the file name. */
  label: (item: T) => string;
}) {
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);

  return (
    <ol className="space-y-2">
      {items.map((item, i) => (
        <li
          key={item.id}
          draggable
          onDragStart={(e) => {
            setDragging(i);
            e.dataTransfer.effectAllowed = 'move';
            // Marks this as an internal drag so the page-wide file drop overlay ignores it.
            e.dataTransfer.setData('text/x-dih-row', String(i));
          }}
          onDragOver={(e) => {
            if (dragging === null) return;
            e.preventDefault();
            setOver(i);
          }}
          onDrop={(e) => {
            e.preventDefault();
            if (dragging !== null) onChange(move(items, dragging, i));
            setDragging(null);
            setOver(null);
          }}
          onDragEnd={() => {
            setDragging(null);
            setOver(null);
          }}
          className={`panel flex items-center gap-3 p-2.5 transition-all duration-150 pointer-fine:cursor-grab ${dragging === i ? 'opacity-40' : ''} ${over === i && dragging !== i ? 'border-accent' : ''}`}
        >
          <span className="w-6 shrink-0 text-center font-mono text-xs text-muted">{i + 1}</span>
          <div className="min-w-0 flex-1">{render(item, i)}</div>
          <div className="flex shrink-0 gap-1">
            <button className="btn px-2 py-1" disabled={i === 0} onClick={() => onChange(move(items, i, i - 1))} aria-label={`Move ${label(item)} up`}>
              ↑
            </button>
            <button className="btn px-2 py-1" disabled={i === items.length - 1} onClick={() => onChange(move(items, i, i + 1))} aria-label={`Move ${label(item)} down`}>
              ↓
            </button>
            <button className="btn px-2 py-1 hover:text-bad" onClick={() => onChange(items.filter((_, k) => k !== i))} aria-label={`Remove ${label(item)}`}>
              ×
            </button>
          </div>
        </li>
      ))}
    </ol>
  );
}
