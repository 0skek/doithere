import { useEffect, useState } from 'react';
import type { ToolProps } from '../ToolApp';
import { Segmented } from '../controls';
import { downloadBlob } from '../../lib/files';
import { local } from '../../lib/storage';
import { inr, inrShort, rupeesInWords } from '../../lib/inr';
import { A4, MM, hasUnprintable, loadPdfLib, text, winAnsi, wrap } from '../../lib/pdf';

type Mode = 'Cash' | 'UPI' | 'Bank transfer' | 'Cheque';
type DateRule = 'first' | 'last';

interface Form {
  tenant: string;
  landlord: string;
  pan: string;
  address: string;
  rent: string;
  from: string; // YYYY-MM
  to: string;
  mode: Mode;
  dateRule: DateRule;
  perPage: '1' | '2' | '3';
}

// Default to the current financial year (April–March), which is what HRA proofs cover.
function fyDefaults() {
  const now = new Date();
  const y = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  return { from: `${y}-04`, to: `${y + 1}-03` };
}

const EMPTY: Form = { tenant: '', landlord: '', pan: '', address: '', rent: '', ...fyDefaults(), mode: 'UPI', dateRule: 'last', perPage: '3' };
const PAN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const STAMP_OVER = 5000;
const PAN_OVER_YEAR = 100000;

function months(from: string, to: string): Date[] {
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  if (!fy || !fm || !ty || !tm) return [];
  const out: Date[] = [];
  for (let y = fy, m = fm; y < ty || (y === ty && m <= tm); m === 12 ? ((m = 1), y++) : m++) {
    out.push(new Date(y, m - 1, 1));
    if (out.length > 36) break;
  }
  return out;
}

const monthName = (d: Date) => d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
const receiptDate = (d: Date, rule: DateRule) => (rule === 'first' ? d : new Date(d.getFullYear(), d.getMonth() + 1, 0));
const dmy = (d: Date) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

function body(f: Form, month: Date, rent: number) {
  return `Received with thanks from ${f.tenant.trim()} a sum of Rs. ${inr(rent)} (${rupeesInWords(rent)}) by ${f.mode.toLowerCase() === 'upi' ? 'UPI' : f.mode.toLowerCase()} towards the rent of the property at ${f.address.trim().replace(/\s*\n\s*/g, ', ')} for the month of ${monthName(month)}.`;
}

async function makePdf(f: Form): Promise<Blob> {
  const { PDFDocument, StandardFonts, rgb } = await loadPdfLib();
  const doc = await PDFDocument.create();
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.09, 0.09, 0.07);
  const muted = rgb(0.42, 0.41, 0.36);
  const rent = parseFloat(f.rent);
  const list = months(f.from, f.to);
  const per = +f.perPage;
  const margin = 14 * MM;
  const gap = 8 * MM;
  const boxH = (A4.h - margin * 2 - gap * (per - 1)) / per;
  const boxW = A4.w - margin * 2;
  const stamp = f.mode === 'Cash' && rent > STAMP_OVER;
  const pan = f.pan.trim().toUpperCase();

  let page = doc.addPage([A4.w, A4.h]);
  list.forEach((m, i) => {
    const slot = i % per;
    if (i > 0 && slot === 0) page = doc.addPage([A4.w, A4.h]);
    const top = A4.h - margin - slot * (boxH + gap);
    const x = margin;
    const pad = 9 * MM;
    page.drawRectangle({ x, y: top - boxH, width: boxW, height: boxH, borderColor: ink, borderWidth: 0.8 });

    // Header
    let y = top - pad - 6;
    text(page, 'RENT RECEIPT', x + pad, y, { font: bold, size: 14, color: ink });
    text(page, `No. ${i + 1}`, x + pad, y - 15, { font: reg, size: 9, color: muted });
    text(page, `Date: ${dmy(receiptDate(m, f.dateRule))}`, x + pad, y, { font: reg, size: 10, color: ink, align: 'right', width: boxW - pad * 2 });
    text(page, monthName(m), x + pad, y - 15, { font: bold, size: 10, color: ink, align: 'right', width: boxW - pad * 2 });

    // Body
    y -= 40;
    const size = per === 3 ? 10 : 11;
    const lines = wrap(body(f, m, rent), reg, size, boxW - pad * 2);
    for (const line of lines) {
      text(page, line, x + pad, y, { font: reg, size, color: ink });
      y -= size * 1.45;
    }

    // Footer: landlord on the left, signature (and stamp box) on the right.
    const fy = top - boxH + pad;
    const lx = x + pad;
    text(page, 'Landlord', lx, fy + 34, { font: reg, size: 8, color: muted });
    text(page, f.landlord.trim(), lx, fy + 20, { font: bold, size: 10.5, color: ink });
    if (pan) text(page, `PAN: ${pan}`, lx, fy + 6, { font: reg, size: 9.5, color: ink });

    const sigW = 46 * MM;
    const sx = x + boxW - pad - sigW;
    if (stamp) {
      const s = 20 * MM;
      const bx = sx - s - 6 * MM;
      page.drawRectangle({ x: bx, y: fy, width: s, height: s, borderColor: muted, borderWidth: 0.6, borderDashArray: [2, 2] });
      text(page, 'Revenue', bx, fy + s / 2 + 2, { font: reg, size: 7, color: muted, align: 'center', width: s });
      text(page, 'stamp', bx, fy + s / 2 - 7, { font: reg, size: 7, color: muted, align: 'center', width: s });
    }
    page.drawLine({ start: { x: sx, y: fy + 12 }, end: { x: sx + sigW, y: fy + 12 }, thickness: 0.6, color: ink });
    text(page, 'Signature of landlord', sx, fy, { font: reg, size: 8, color: muted, align: 'center', width: sigW });
  });

  doc.setTitle(winAnsi(`Rent receipts — ${f.tenant.trim()}`));
  doc.setCreator('DoItHere');
  return new Blob([(await doc.save()) as BlobPart], { type: 'application/pdf' });
}

function Field({ label, hint, error, children }: { label: string; hint?: React.ReactNode; error?: string | null; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="label mb-1.5 block">{label}</span>
      {children}
      {error ? <span className="mt-1 block text-xs text-bad">{error}</span> : hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

export default function RentReceiptTool(_: ToolProps) {
  const [f, setF] = useState<Form>(() => local.get('rent', EMPTY));
  const [busy, setBusy] = useState(false);
  useEffect(() => local.set('rent', f), [f]);
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  const rent = parseFloat(f.rent);
  const list = months(f.from, f.to);
  const pan = f.pan.trim().toUpperCase();
  const panBad = !!pan && !PAN.test(pan);
  const total = rent > 0 ? rent * list.length : 0;
  const yearly = rent > 0 ? rent * 12 : 0;
  const missing = [!f.tenant.trim() && 'tenant name', !f.landlord.trim() && 'landlord name', !f.address.trim() && 'address', !(rent > 0) && 'monthly rent', !list.length && 'a valid month range']
    .filter(Boolean)
    .join(', ');
  const unprintable = hasUnprintable(f.tenant + f.landlord + f.address);

  const download = async () => {
    setBusy(true);
    try {
      const name = f.tenant.trim().split(/\s+/)[0]?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'tenant';
      downloadBlob(await makePdf(f), `rent-receipts-${name}-${f.from}-to-${f.to}.pdf`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      <form className="panel space-y-4 p-4 sm:p-5" onSubmit={(e) => e.preventDefault()}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Tenant name (you)">
            <input className="field text-base" value={f.tenant} onChange={set('tenant')} autoComplete="name" />
          </Field>
          <Field label="Monthly rent (₹)" error={f.rent && !(rent > 0) ? 'Enter an amount like 15000.' : null}>
            <input className="field font-mono text-base" value={f.rent} onChange={set('rent')} inputMode="decimal" placeholder="15000" />
          </Field>
          <Field label="Landlord name">
            <input className="field text-base" value={f.landlord} onChange={set('landlord')} />
          </Field>
          <Field
            label="Landlord PAN"
            error={panBad ? 'A PAN looks like ABCDE1234F.' : null}
            hint={yearly > PAN_OVER_YEAR && !pan ? <span className="text-warn">Rent is over ₹1,00,000 a year — employers usually need the landlord’s PAN.</span> : 'Optional for low rents.'}
          >
            <input className="field font-mono text-base uppercase" value={f.pan} onChange={set('pan')} maxLength={10} autoCapitalize="characters" spellCheck={false} placeholder="ABCDE1234F" />
          </Field>
        </div>
        <Field label="Rented property address">
          <textarea className="field min-h-20 text-base" value={f.address} onChange={set('address')} autoComplete="street-address" />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="From month">
            <input type="month" className="field text-base" value={f.from} onChange={set('from')} />
          </Field>
          <Field label="To month" error={f.from && f.to && !list.length ? '“To” must be after “From”.' : null}>
            <input type="month" className="field text-base" value={f.to} onChange={set('to')} />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Paid by">
            <select className="field text-base" value={f.mode} onChange={set('mode')}>
              {(['UPI', 'Bank transfer', 'Cheque', 'Cash'] as Mode[]).map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </Field>
          <Segmented
            label="Receipt dated"
            value={f.dateRule}
            options={[
              ['first', '1st of month'],
              ['last', 'Month end'],
            ]}
            onChange={(dateRule) => setF({ ...f, dateRule })}
          />
        </div>
        <Segmented
          label="Receipts per A4 page"
          value={f.perPage}
          options={[
            ['1', '1'],
            ['2', '2'],
            ['3', '3'],
          ]}
          onChange={(perPage) => setF({ ...f, perPage })}
        />
        {unprintable && <p className="text-sm text-warn">Some letters (e.g. Hindi script) can’t be printed in this PDF and will show as “?”. Please type names and address in English letters.</p>}
        <p className="text-xs text-muted">
          Saved on this device only.{' '}
          <button type="button" className="underline underline-offset-2 hover:text-ink" onClick={() => (setF(EMPTY), local.remove('rent'))}>
            Clear
          </button>
        </p>
      </form>

      <aside className="panel h-fit p-4 sm:p-5">
        <p className="label">Preview</p>
        <div className="mt-3 rounded-lg border border-line bg-white p-4 text-[13px] leading-relaxed text-[#16150f]">
          <div className="flex justify-between">
            <span className="font-bold">RENT RECEIPT</span>
            <span>{list[0] ? dmy(receiptDate(list[0], f.dateRule)) : '—'}</span>
          </div>
          <p className="mt-2">{rent > 0 && list[0] ? body(f, list[0], rent) : <span className="text-[#6b685c]">Fill in the form to see a receipt.</span>}</p>
          <div className="mt-3 flex items-end justify-between gap-2 text-[12px]">
            <span>
              <span className="block font-bold">{f.landlord || 'Landlord'}</span>
              {pan && <span>PAN: {pan}</span>}
            </span>
            {f.mode === 'Cash' && rent > STAMP_OVER && <span className="grid h-10 w-10 place-items-center border border-dashed border-[#6b685c] text-[9px] text-[#6b685c]">Stamp</span>}
            <span className="border-t border-[#16150f] px-2 pt-0.5 text-[10px] text-[#6b685c]">Signature</span>
          </div>
        </div>
        <p className="mt-3 text-sm text-muted">
          {list.length} receipt{list.length === 1 ? '' : 's'}
          {total > 0 && <> · total ₹{inrShort(total)}</>}
          {f.mode === 'Cash' && rent > STAMP_OVER && <> · with a revenue stamp box (cash over ₹5,000)</>}
        </p>
        <button className="btn btn-primary mt-4 w-full py-3 text-base" disabled={!!missing || panBad || busy} onClick={download}>
          {busy ? 'Making PDF…' : `Download ${list.length || ''} receipts (PDF)`}
        </button>
        {missing && <p className="mt-2 text-xs text-muted">Still needed: {missing}.</p>}
        <p className="mt-4 text-xs text-muted">Print, then have your landlord sign each receipt. This is a tool, not tax advice — check what your employer accepts.</p>
      </aside>
    </div>
  );
}
