import { useEffect, useState } from 'react';
import type { PDFDocument, PDFField } from 'pdf-lib';
import DropZone from '../DropZone';
import type { ToolProps } from '../ToolApp';
import { hasUnprintable, loadForEdit, loadPdfLib, pdfBlob, winAnsi } from '../../lib/pdf';
import { baseName, downloadBlob, formatBytes } from '../../lib/files';

type Kind = 'text' | 'check' | 'choice' | 'radio' | 'list';
type Value = string | boolean | string[];

interface Field {
  name: string;
  label: string;
  kind: Kind;
  /** 1-based; 0 when the widget isn't attached to a page we can find. */
  page: number;
  options?: string[];
  multiline?: boolean;
  maxLength?: number;
  readOnly: boolean;
}

/** "applicant.full_name[0]" -> "Full name" */
export function humanize(name: string) {
  const last = name.split('.').pop()!.replace(/\[\d+\]/g, '');
  const words = last
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : name;
}

async function readFields(doc: PDFDocument) {
  const lib = await loadPdfLib();
  const form = doc.getForm();
  const pages = doc.getPages();
  const refPage = new Map(pages.map((p, i) => [p.ref.toString(), i + 1]));
  // Widgets without a /P entry: find them in each page's annotation list.
  const annotPage = new Map<string, number>();
  pages.forEach((p, i) => {
    const annots = p.node.Annots();
    annots?.asArray().forEach((r) => annotPage.set(r.toString(), i + 1));
  });

  const pageOf = (f: PDFField) => {
    for (const w of f.acroField.getWidgets()) {
      const p = w.P();
      if (p && refPage.has(p.toString())) return refPage.get(p.toString())!;
      const ref = doc.context.getObjectRef(w.dict);
      if (ref && annotPage.has(ref.toString())) return annotPage.get(ref.toString())!;
    }
    return 0;
  };

  const fields: Field[] = [];
  const values: Record<string, Value> = {};
  for (const f of form.getFields()) {
    const base = { name: f.getName(), label: humanize(f.getName()), page: pageOf(f), readOnly: f.isReadOnly() };
    if (f instanceof lib.PDFTextField) {
      fields.push({ ...base, kind: 'text', multiline: f.isMultiline(), maxLength: f.getMaxLength() });
      values[base.name] = f.getText() ?? '';
    } else if (f instanceof lib.PDFCheckBox) {
      fields.push({ ...base, kind: 'check' });
      values[base.name] = f.isChecked();
    } else if (f instanceof lib.PDFDropdown) {
      fields.push({ ...base, kind: 'choice', options: f.getOptions() });
      values[base.name] = f.getSelected()[0] ?? '';
    } else if (f instanceof lib.PDFRadioGroup) {
      fields.push({ ...base, kind: 'radio', options: f.getOptions() });
      values[base.name] = f.getSelected() ?? '';
    } else if (f instanceof lib.PDFOptionList) {
      fields.push({ ...base, kind: 'list', options: f.getOptions() });
      values[base.name] = f.getSelected();
    }
    // Buttons and signature fields can't be filled with text; they are left as they are.
  }
  fields.sort((a, b) => (a.page || 1e9) - (b.page || 1e9));
  return { fields, values, xfa: form.hasXFA() };
}

export default function PdfFormTool({ tool, initialFiles }: ToolProps) {
  const [file, setFile] = useState<File | null>(null);
  const [fields, setFields] = useState<Field[] | null>(null);
  const [values, setValues] = useState<Record<string, Value>>({});
  const [initial, setInitial] = useState<Record<string, Value>>({});
  const [xfa, setXfa] = useState(false);
  const [flatten, setFlatten] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const load = async (files: File[]) => {
    const f = files[0];
    setFile(f);
    setFields(null);
    setError(null);
    setResult(null);
    try {
      const r = await readFields(await loadForEdit(f));
      setFields(r.fields);
      setValues(r.values);
      setInitial(r.values);
      setXfa(r.xfa);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  useEffect(() => {
    if (initialFiles.length) load(initialFiles);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const set = (name: string, v: Value) => {
    setValues((vs) => ({ ...vs, [name]: v }));
    setResult(null);
  };

  const filled = fields?.filter((f) => {
    const v = values[f.name];
    return Array.isArray(v) ? v.length > 0 : typeof v === 'boolean' ? v : !!v;
  }).length;
  const odd = fields?.some((f) => f.kind === 'text' && hasUnprintable(String(values[f.name] ?? '')));

  const download = async () => {
    if (!file || !fields) return;
    setBusy(true);
    setError(null);
    try {
      const lib = await loadPdfLib();
      const doc = await loadForEdit(file);
      const form = doc.getForm();
      for (const f of fields) {
        if (f.readOnly) continue;
        const v = values[f.name];
        const field = form.getField(f.name);
        if (field instanceof lib.PDFTextField) {
          // winAnsi flattens line breaks, so clean each line of a multi-line box on its own.
          field.setText(String(v ?? '').split(/\r?\n/).map(winAnsi).join(f.multiline ? '\n' : ' ') || undefined);
        } else if (field instanceof lib.PDFCheckBox) {
          if (v) field.check();
          else field.uncheck();
        } else if (field instanceof lib.PDFDropdown || field instanceof lib.PDFRadioGroup) {
          if (v) field.select(String(v));
          else field.clear();
        } else if (field instanceof lib.PDFOptionList) {
          if ((v as string[]).length) field.select(v as string[]);
          else field.clear();
        }
      }
      // XFA forms keep a second copy of the form that some readers show instead; drop it so the filled one wins.
      if (form.hasXFA()) form.deleteXFA();
      form.updateFieldAppearances(await doc.embedFont(lib.StandardFonts.Helvetica));
      if (flatten) form.flatten();
      const blob = pdfBlob(await doc.save({ useObjectStreams: true }));
      downloadBlob(blob, `${baseName(file.name)}-filled.pdf`);
      setResult(`${filled} of ${fields.length} fields filled · ${formatBytes(blob.size)}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const pages = fields ? [...new Set(fields.map((f) => f.page))] : [];

  const control = (f: Field) => {
    const id = `f-${f.name}`;
    const v = values[f.name];
    if (f.kind === 'check')
      return (
        <label key={f.name} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
          <input type="checkbox" className="h-5 w-5 accent-[var(--color-accent)]" checked={!!v} disabled={f.readOnly} onChange={(e) => set(f.name, e.target.checked)} />
          <span>{f.label}</span>
        </label>
      );
    if (f.kind === 'radio')
      return (
        <fieldset key={f.name}>
          <legend className="label mb-1.5">{f.label}</legend>
          <div className="flex flex-wrap gap-x-5 gap-y-1">
            {f.options!.map((o) => (
              <label key={o} className="flex min-h-10 cursor-pointer items-center gap-2 text-sm">
                <input type="radio" name={id} className="h-4 w-4 accent-[var(--color-accent)]" checked={v === o} disabled={f.readOnly} onChange={() => set(f.name, o)} />
                {o}
              </label>
            ))}
          </div>
        </fieldset>
      );
    return (
      <label key={f.name} className="block">
        <span className="label mb-1.5 flex justify-between gap-2">
          <span>{f.label}</span>
          {f.maxLength ? (
            <span className="tabular-nums normal-case tracking-normal">
              {String(v ?? '').length}/{f.maxLength}
            </span>
          ) : null}
        </span>
        {f.kind === 'text' &&
          (f.multiline ? (
            <textarea className="field min-h-24 text-base" value={String(v ?? '')} maxLength={f.maxLength} readOnly={f.readOnly} onChange={(e) => set(f.name, e.target.value)} />
          ) : (
            <input className="field text-base" value={String(v ?? '')} maxLength={f.maxLength} readOnly={f.readOnly} onChange={(e) => set(f.name, e.target.value)} />
          ))}
        {f.kind === 'choice' && (
          <select className="field text-base" value={String(v ?? '')} disabled={f.readOnly} onChange={(e) => set(f.name, e.target.value)}>
            <option value="">—</option>
            {f.options!.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </select>
        )}
        {f.kind === 'list' && (
          <select multiple className="field text-base" value={v as string[]} disabled={f.readOnly} onChange={(e) => set(f.name, [...e.target.selectedOptions].map((o) => o.value))}>
            {f.options!.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </select>
        )}
      </label>
    );
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="space-y-4">
        <DropZone accept={tool.accepts} multiple={false} onFiles={load} compact={!!file} />
        {file && fields && fields.length === 0 && (
          <div className="panel pop p-5 text-sm">
            <p className="font-medium">This PDF has no fillable fields.</p>
            <p className="mt-1 text-muted [text-wrap:pretty]">
              {xfa
                ? 'It is an XFA form (the kind that says “Please wait…” in most viewers). Those only open in Adobe Acrobat Reader.'
                : 'It is a flat document: the boxes are only drawn on the page. To write on it, print it, or add text with an editor.'}
            </p>
          </div>
        )}
        {fields &&
          pages.map((p) => (
            <section key={p} className="panel space-y-4 p-4 sm:p-5">
              <h2 className="label">{p ? `Page ${p}` : 'Other fields'}</h2>
              {fields.filter((f) => f.page === p).map(control)}
            </section>
          ))}
        {error && <p className="pop text-sm text-bad">{error}</p>}
      </div>
      <aside className="panel h-fit space-y-5 p-5 lg:sticky lg:top-20">
        <div className="rounded-lg border border-line px-3 py-2.5">
          <p className="label">Filled</p>
          <p className="mt-0.5 font-mono text-sm tabular-nums">{fields ? `${filled} of ${fields.length} fields` : '—'}</p>
          {fields && fields.length > 0 && (
            <div className="mt-2 h-1 overflow-hidden rounded bg-line/60">
              <div className="h-full bg-good transition-[width] duration-300" style={{ width: `${((filled ?? 0) / fields.length) * 100}%` }} />
            </div>
          )}
        </div>
        {odd && <p className="text-xs text-warn">Only Latin letters can be printed in PDF form fields here; other characters will show as “?”.</p>}
        <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-line p-3 hover:border-muted">
          <input type="checkbox" className="mt-1 h-4 w-4 accent-[var(--color-accent)]" checked={flatten} onChange={(e) => setFlatten(e.target.checked)} />
          <span className="text-sm">
            <span className="font-medium">Lock the answers</span>
            <span className="mt-0.5 block text-xs text-muted">Turns the fields into plain text on the page, so nobody can change them. Leave off if you’ll edit later.</span>
          </span>
        </label>
        <button className="btn btn-primary w-full py-3 text-base" disabled={!fields?.length || busy} onClick={download}>
          {busy ? 'Filling…' : !file ? 'Add a PDF form' : 'Download filled PDF'}
        </button>
        {fields && fields.length > 0 && (
          <button className="btn w-full" onClick={() => (setValues(initial), setResult(null))}>
            Undo my changes
          </button>
        )}
        {result && <p className="pop text-sm text-good">✓ Downloaded · {result}</p>}
        <p className="text-xs text-muted">What you type stays in this tab. Need to sign too? Use Sign PDF on the filled file.</p>
      </aside>
    </div>
  );
}
