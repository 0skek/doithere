import { useEffect, useMemo, useState } from 'react';
import type { ToolProps } from '../ToolApp';
import { downloadBlob } from '../../lib/files';
import { local } from '../../lib/storage';
import { inr, paise, rupeesInWords } from '../../lib/inr';
import { A4, hasUnprintable, loadPdfLib, text, winAnsi, wrap } from '../../lib/pdf';
import gst from '../../data/gst.json';

const STATES = gst.states as [string, string, 'S' | 'UT'][];
const stateName = (code: string) => STATES.find((s) => s[0] === code)?.[1] ?? '';
const isUT = (code: string) => STATES.find((s) => s[0] === code)?.[2] === 'UT';

interface Profile {
  name: string;
  address: string;
  gstin: string;
  state: string;
  phone: string;
  email: string;
  logo: string; // data URL, downscaled
  bankName: string;
  account: string;
  ifsc: string;
  terms: string;
  prefix: string;
  next: number;
}

interface Item {
  id: number;
  desc: string;
  hsn: string;
  qty: string;
  unit: string;
  rate: string;
  gst: number;
}

interface Invoice {
  number: string;
  date: string;
  buyer: string;
  buyerAddress: string;
  buyerGstin: string;
  buyerState: string;
  pos: string; // place of supply
  reverse: boolean;
  items: Item[];
}

const PROFILE: Profile = { name: '', address: '', gstin: '', state: '27', phone: '', email: '', logo: '', bankName: '', account: '', ifsc: '', terms: '', prefix: 'INV-', next: 1 };
let itemSeq = 1;
const newItem = (): Item => ({ id: itemSeq++, desc: '', hsn: '', qty: '1', unit: 'Nos', rate: '', gst: 18 });
const today = () => new Date().toISOString().slice(0, 10);

/** GSTIN: 15 chars, state code + PAN + entity + Z + mod-36 check digit. */
const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export function gstinValid(g: string): boolean {
  if (!GSTIN_RE.test(g)) return false;
  const cp = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const v = cp.indexOf(g[i]) * (i % 2 ? 2 : 1);
    sum += Math.floor(v / 36) + (v % 36);
  }
  return cp[(36 - (sum % 36)) % 36] === g[14];
}

interface Line extends Item {
  q: number;
  r: number;
  taxable: number;
  tax: number;
}

function compute(inv: Invoice, sellerState: string) {
  const inter = inv.pos !== sellerState;
  const lines: Line[] = inv.items
    .filter((it) => it.desc.trim() || parseFloat(it.rate) > 0)
    .map((it) => {
      const q = parseFloat(it.qty) || 0;
      const r = parseFloat(it.rate) || 0;
      const taxable = paise(q * r);
      return { ...it, q, r, taxable, tax: paise((taxable * it.gst) / 100) };
    });
  // Per-rate summary; CGST and SGST are each half of the tax, rounded to paise.
  const byRate = new Map<number, { taxable: number; tax: number }>();
  for (const l of lines) {
    const s = byRate.get(l.gst) ?? { taxable: 0, tax: 0 };
    s.taxable = paise(s.taxable + l.taxable);
    s.tax = paise(s.tax + l.tax);
    byRate.set(l.gst, s);
  }
  const summary = [...byRate.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([rate, s]) => {
      const half = paise(s.tax / 2);
      return { rate, taxable: s.taxable, igst: inter ? s.tax : 0, cgst: inter ? 0 : half, sgst: inter ? 0 : paise(s.tax - half) };
    });
  const taxable = paise(summary.reduce((a, s) => a + s.taxable, 0));
  const igst = paise(summary.reduce((a, s) => a + s.igst, 0));
  const cgst = paise(summary.reduce((a, s) => a + s.cgst, 0));
  const sgst = paise(summary.reduce((a, s) => a + s.sgst, 0));
  const exact = paise(taxable + igst + cgst + sgst);
  const total = Math.round(exact);
  return { inter, lines, summary, taxable, igst, cgst, sgst, roundOff: paise(total - exact), total, sgstLabel: isUT(sellerState) ? 'UTGST' : 'SGST' };
}

type Calc = ReturnType<typeof compute>;
const rateLabel = (r: number) => `${r}%`;

async function makePdf(p: Profile, inv: Invoice, c: Calc): Promise<Blob> {
  const { PDFDocument, StandardFonts, rgb } = await loadPdfLib();
  const doc = await PDFDocument.create();
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.09, 0.09, 0.07);
  const muted = rgb(0.4, 0.39, 0.35);
  const rule = rgb(0.8, 0.79, 0.74);
  const fill = rgb(0.95, 0.94, 0.91);
  const M = 36;
  const W = A4.w - M * 2;
  const R = M + W;

  let page = doc.addPage([A4.w, A4.h]);
  let y = A4.h - M;

  // --- Header: seller (left), invoice facts (right) ---
  let lx = M;
  if (p.logo) {
    try {
      const bytes = Uint8Array.from(atob(p.logo.slice(p.logo.indexOf(',') + 1)), (ch) => ch.charCodeAt(0));
      const img = p.logo.startsWith('data:image/png') ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
      const h = 46;
      const w = Math.min(120, (img.width / img.height) * h);
      page.drawImage(img, { x: M, y: y - h, width: w, height: h * (w / ((img.width / img.height) * h)) });
      lx = M + w + 12;
    } catch {
      /* unreadable logo: skip it rather than fail the invoice */
    }
  }
  const colW = W * 0.55 - (lx - M);
  let ly = y - 12;
  for (const l of wrap(p.name, bold, 13, colW)) {
    text(page, l, lx, ly, { font: bold, size: 13, color: ink });
    ly -= 15;
  }
  for (const l of wrap(p.address, reg, 8.5, colW)) {
    text(page, l, lx, ly, { font: reg, size: 8.5, color: muted });
    ly -= 11;
  }
  if (p.gstin) {
    text(page, `GSTIN: ${p.gstin}`, lx, ly, { font: bold, size: 8.5, color: ink });
    ly -= 11;
  }
  text(page, `State: ${stateName(p.state)} (${p.state})`, lx, ly, { font: reg, size: 8.5, color: muted });
  ly -= 11;
  const contact = [p.phone, p.email].filter(Boolean).join('  ·  ');
  if (contact) {
    text(page, contact, lx, ly, { font: reg, size: 8.5, color: muted });
    ly -= 11;
  }

  text(page, 'TAX INVOICE', M, y - 14, { font: bold, size: 16, color: ink, align: 'right', width: W });
  const facts: [string, string][] = [
    ['Invoice no.', inv.number],
    ['Date', new Date(inv.date + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })],
    ['Place of supply', `${stateName(inv.pos)} (${inv.pos})`],
    ['Reverse charge', inv.reverse ? 'Yes' : 'No'],
  ];
  let ry = y - 32;
  for (const [k, v] of facts) {
    text(page, k, R - 210, ry, { font: reg, size: 8.5, color: muted });
    text(page, v, R - 120, ry, { font: bold, size: 8.5, color: ink, align: 'right', width: 120 });
    ry -= 12;
  }
  y = Math.min(ly, ry) - 10;

  // --- Bill to ---
  page.drawLine({ start: { x: M, y }, end: { x: R, y }, thickness: 0.6, color: rule });
  y -= 14;
  text(page, 'BILL TO', M, y, { font: bold, size: 7.5, color: muted });
  y -= 13;
  text(page, inv.buyer, M, y, { font: bold, size: 10.5, color: ink });
  y -= 12;
  for (const l of wrap(inv.buyerAddress, reg, 8.5, W * 0.6)) {
    text(page, l, M, y, { font: reg, size: 8.5, color: muted });
    y -= 11;
  }
  const buyerBits = [inv.buyerGstin && `GSTIN: ${inv.buyerGstin}`, inv.buyerState && `State: ${stateName(inv.buyerState)} (${inv.buyerState})`].filter(Boolean).join('    ');
  if (buyerBits) {
    text(page, buyerBits, M, y, { font: reg, size: 8.5, color: ink });
    y -= 11;
  }
  y -= 10;

  // --- Items table (repeats its header on new pages) ---
  const cols = [
    { k: '#', w: 20, a: 'left' as const },
    { k: 'Description', w: 0, a: 'left' as const },
    { k: 'HSN/SAC', w: 52, a: 'left' as const },
    { k: 'Qty', w: 44, a: 'right' as const },
    { k: 'Rate', w: 60, a: 'right' as const },
    { k: 'Taxable value', w: 70, a: 'right' as const },
    { k: 'GST', w: 34, a: 'right' as const },
    { k: 'Amount', w: 70, a: 'right' as const },
  ];
  cols[1].w = W - cols.reduce((s, c) => s + c.w, 0);
  const xs: number[] = [];
  cols.reduce((x, c) => (xs.push(x), x + c.w), M);
  const pad = 4;
  const head = () => {
    page.drawRectangle({ x: M, y: y - 16, width: W, height: 18, color: fill });
    cols.forEach((c, i) => text(page, c.k, xs[i] + pad, y - 10, { font: bold, size: 7.5, color: ink, align: c.a, width: c.w - pad * 2 }));
    y -= 22;
  };
  const ensure = (h: number) => {
    if (y - h < M + 20) {
      page = doc.addPage([A4.w, A4.h]);
      y = A4.h - M;
      text(page, `${inv.number} (continued)`, M, y, { font: reg, size: 8, color: muted });
      y -= 16;
      head();
    }
  };
  head();
  c.lines.forEach((l, i) => {
    const desc = wrap(l.desc || '-', reg, 8.5, cols[1].w - pad * 2);
    const h = Math.max(1, desc.length) * 11 + 6;
    ensure(h);
    const cells = [String(i + 1), '', l.hsn, `${l.q} ${l.unit}`.trim(), inr(l.r), inr(l.taxable), rateLabel(l.gst), inr(paise(l.taxable + l.tax))];
    cells.forEach((s, ci) => ci !== 1 && text(page, s, xs[ci] + pad, y - 8, { font: reg, size: 8.5, color: ink, align: cols[ci].a, width: cols[ci].w - pad * 2 }));
    desc.forEach((d, di) => text(page, d, xs[1] + pad, y - 8 - di * 11, { font: reg, size: 8.5, color: ink }));
    y -= h;
    page.drawLine({ start: { x: M, y: y + 2 }, end: { x: R, y: y + 2 }, thickness: 0.4, color: rule });
  });
  y -= 8;

  // --- Tax summary by rate (left) and totals (right) ---
  const taxCols = c.inter ? ['Rate', 'Taxable', 'IGST'] : ['Rate', 'Taxable', 'CGST', c.sgstLabel];
  const tw = W * 0.5;
  const tcw = tw / taxCols.length;
  const rows = c.summary.map((s) => (c.inter ? [rateLabel(s.rate), inr(s.taxable), inr(s.igst)] : [rateLabel(s.rate), inr(s.taxable), inr(s.cgst), inr(s.sgst)]));
  const totals: [string, string, boolean?][] = [
    ['Taxable value', inr(c.taxable)],
    ...(c.inter ? [['IGST', inr(c.igst)] as [string, string]] : [['CGST', inr(c.cgst)] as [string, string], [c.sgstLabel, inr(c.sgst)] as [string, string]]),
    ...(c.roundOff ? [['Round off', (c.roundOff > 0 ? '+' : '') + inr(c.roundOff)] as [string, string]] : []),
    ['Total (Rs.)', inr(c.total), true],
  ];
  ensure(Math.max(rows.length + 1, totals.length) * 13 + 60);
  const top = y;
  page.drawRectangle({ x: M, y: y - 14, width: tw, height: 15, color: fill });
  taxCols.forEach((k, i) => text(page, k, M + i * tcw + pad, y - 10, { font: bold, size: 7.5, color: ink, align: i ? 'right' : 'left', width: tcw - pad * 2 }));
  y -= 26;
  rows.forEach((r) => {
    r.forEach((s, i) => text(page, s, M + i * tcw + pad, y, { font: reg, size: 8, color: ink, align: i ? 'right' : 'left', width: tcw - pad * 2 }));
    y -= 12;
  });
  let ty = top - 10;
  const tx = M + W * 0.6;
  totals.forEach(([k, v, strong]) => {
    if (strong) {
      ty -= 4;
      page.drawLine({ start: { x: tx, y: ty + 11 }, end: { x: R, y: ty + 11 }, thickness: 0.6, color: ink });
    }
    text(page, k, tx, ty, { font: strong ? bold : reg, size: strong ? 10.5 : 8.5, color: strong ? ink : muted });
    text(page, v, tx, ty, { font: bold, size: strong ? 10.5 : 8.5, color: ink, align: 'right', width: R - tx });
    ty -= strong ? 16 : 12;
  });
  y = Math.min(y, ty) - 8;
  for (const l of wrap(`Amount in words: ${rupeesInWords(c.total)}`, bold, 8.5, W)) {
    ensure(12);
    text(page, l, M, y, { font: bold, size: 8.5, color: ink });
    y -= 12;
  }
  y -= 14;

  // --- Bank + terms (left), signature (right) ---
  ensure(90);
  const blockTop = y;
  const bank = [p.bankName && `Bank: ${p.bankName}`, p.account && `A/c no.: ${p.account}`, p.ifsc && `IFSC: ${p.ifsc}`].filter(Boolean) as string[];
  if (bank.length) {
    text(page, 'BANK DETAILS', M, y, { font: bold, size: 7.5, color: muted });
    y -= 12;
    bank.forEach((b) => {
      text(page, b, M, y, { font: reg, size: 8.5, color: ink });
      y -= 11;
    });
    y -= 6;
  }
  if (p.terms.trim()) {
    text(page, 'TERMS', M, y, { font: bold, size: 7.5, color: muted });
    y -= 12;
    for (const l of wrap(p.terms, reg, 8, W * 0.55)) {
      ensure(11);
      text(page, l, M, y, { font: reg, size: 8, color: muted });
      y -= 10.5;
    }
  }
  text(page, `For ${p.name}`, M, blockTop, { font: bold, size: 8.5, color: ink, align: 'right', width: W });
  page.drawLine({ start: { x: R - 150, y: blockTop - 48 }, end: { x: R, y: blockTop - 48 }, thickness: 0.6, color: ink });
  text(page, 'Authorised signatory', M, blockTop - 60, { font: reg, size: 8, color: muted, align: 'right', width: W });

  doc.setTitle(winAnsi(`Tax invoice ${inv.number}`));
  doc.setCreator('DoItHere');
  return new Blob([(await doc.save()) as BlobPart], { type: 'application/pdf' });
}

/** Downscale a logo to ≤ 300 px PNG so the saved profile stays small. */
async function logoDataUrl(file: File): Promise<string> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 300 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return c.toDataURL('image/png');
}

function F({ label, error, hint, className = '', children }: { label: string; error?: string | null; hint?: React.ReactNode; className?: string; children: React.ReactNode }) {
  return (
    <label className={`block ${className}`}>
      <span className="label mb-1.5 block">{label}</span>
      {children}
      {error ? <span className="mt-1 block text-xs text-bad">{error}</span> : hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

function StateSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <select className="field text-base" value={value} onChange={(e) => onChange(e.target.value)}>
      {STATES.map(([code, name]) => (
        <option key={code} value={code}>
          {code} · {name}
        </option>
      ))}
    </select>
  );
}

const gstinError = (g: string) => (g && !gstinValid(g) ? (GSTIN_RE.test(g) ? 'The check digit doesn’t match — please re-check.' : 'A GSTIN is 15 characters, like 27ABCDE1234F1Z5.') : null);

export default function GstInvoiceTool(_: ToolProps) {
  const [p, setP] = useState<Profile>(() => local.get('gst-profile', PROFILE));
  const [editingProfile, setEditingProfile] = useState(() => !local.getRaw('gst-profile'));
  const [inv, setInv] = useState<Invoice>(() => ({
    number: `${p.prefix}${p.next}`,
    date: today(),
    buyer: '',
    buyerAddress: '',
    buyerGstin: '',
    buyerState: p.state,
    pos: p.state,
    reverse: false,
    items: [newItem()],
  }));
  const [busy, setBusy] = useState(false);
  const [legacy, setLegacy] = useState(false);
  useEffect(() => local.set('gst-profile', p), [p]);

  const c = useMemo(() => compute(inv, p.state), [inv, p.state]);
  const setPf = (k: keyof Profile) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setP({ ...p, [k]: k === 'gstin' || k === 'ifsc' ? e.target.value.toUpperCase().trim() : e.target.value });
  const setIv = (k: keyof Invoice) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setInv({ ...inv, [k]: k === 'buyerGstin' ? e.target.value.toUpperCase().trim() : e.target.value });
  const setItem = (id: number, patch: Partial<Item>) => setInv({ ...inv, items: inv.items.map((it) => (it.id === id ? { ...it, ...patch } : it)) });

  // Seller GSTIN → state; buyer GSTIN → buyer state and place of supply.
  useEffect(() => {
    const s = p.gstin.slice(0, 2);
    if (GSTIN_RE.test(p.gstin) && stateName(s) && s !== p.state) setP((x) => ({ ...x, state: s }));
  }, [p.gstin]);
  useEffect(() => {
    const s = inv.buyerGstin.slice(0, 2);
    if (GSTIN_RE.test(inv.buyerGstin) && stateName(s)) setInv((x) => ({ ...x, buyerState: s, pos: s }));
  }, [inv.buyerGstin]);

  const rates = legacy ? [...gst.rates, ...gst.legacyRates].sort((a, b) => a - b) : gst.rates;
  const missing = [!p.name.trim() && 'your business name', !inv.buyer.trim() && 'buyer name', !inv.number.trim() && 'invoice number', !c.lines.length && 'at least one item'].filter(Boolean).join(', ');
  const unprintable = hasUnprintable([p.name, p.address, p.terms, inv.buyer, inv.buyerAddress, ...inv.items.map((i) => i.desc)].join(' '));

  const download = async () => {
    setBusy(true);
    try {
      downloadBlob(await makePdf(p, inv, c), `invoice-${inv.number.replace(/[^a-z0-9-]+/gi, '_')}.pdf`);
      // Move the counter on when the proposed number was used; keep the buyer form for edits.
      if (inv.number === `${p.prefix}${p.next}`) {
        const next = p.next + 1;
        setP({ ...p, next });
        setInv((x) => ({ ...x, number: `${p.prefix}${next}` }));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="space-y-4">
        {/* Your business */}
        <section className="panel p-4 sm:p-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="label">Your business</h2>
            {!editingProfile && (
              <button className="text-sm underline underline-offset-4 hover:text-accent" onClick={() => setEditingProfile(true)}>
                Edit
              </button>
            )}
          </div>
          {!editingProfile ? (
            <div className="mt-2 flex items-center gap-3">
              {p.logo && <img src={p.logo} alt="" className="h-10 w-auto max-w-24 object-contain" />}
              <div className="min-w-0 text-sm">
                <p className="truncate font-medium">{p.name || 'Unnamed business'}</p>
                <p className="truncate font-mono text-xs text-muted">
                  {p.gstin || 'No GSTIN'} · {stateName(p.state)}
                </p>
              </div>
            </div>
          ) : (
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              <F label="Business name" className="sm:col-span-2">
                <input className="field text-base" value={p.name} onChange={setPf('name')} autoComplete="organization" />
              </F>
              <F label="Address" className="sm:col-span-2">
                <textarea className="field min-h-16 text-base" value={p.address} onChange={setPf('address')} />
              </F>
              <F label="GSTIN" error={gstinError(p.gstin)}>
                <input className="field font-mono text-base" value={p.gstin} onChange={setPf('gstin')} maxLength={15} spellCheck={false} autoCapitalize="characters" />
              </F>
              <F label="State">
                <StateSelect value={p.state} onChange={(state) => setP({ ...p, state })} />
              </F>
              <F label="Phone">
                <input className="field text-base" value={p.phone} onChange={setPf('phone')} inputMode="tel" autoComplete="tel" />
              </F>
              <F label="Email">
                <input className="field text-base" value={p.email} onChange={setPf('email')} inputMode="email" autoComplete="email" />
              </F>
              <F label="Bank name">
                <input className="field text-base" value={p.bankName} onChange={setPf('bankName')} />
              </F>
              <div className="grid grid-cols-2 gap-2">
                <F label="Account no.">
                  <input className="field font-mono text-base" value={p.account} onChange={setPf('account')} inputMode="numeric" />
                </F>
                <F label="IFSC">
                  <input className="field font-mono text-base" value={p.ifsc} onChange={setPf('ifsc')} maxLength={11} />
                </F>
              </div>
              <F label="Terms / notes on every invoice" className="sm:col-span-2">
                <textarea className="field min-h-14 text-base" value={p.terms} onChange={setPf('terms')} placeholder="e.g. Payment due within 15 days." />
              </F>
              <div className="flex flex-wrap items-end gap-3 sm:col-span-2">
                <F label="Logo (optional)">
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="block text-sm file:btn file:mr-3"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (file) setP({ ...p, logo: await logoDataUrl(file) });
                    }}
                  />
                </F>
                {p.logo && (
                  <button className="text-sm text-muted underline underline-offset-4 hover:text-ink" onClick={() => setP({ ...p, logo: '' })}>
                    Remove logo
                  </button>
                )}
                <button className="btn btn-primary ml-auto" disabled={!p.name.trim()} onClick={() => setEditingProfile(false)}>
                  Save profile
                </button>
              </div>
              <p className="text-xs text-muted sm:col-span-2">Stored in this browser only, so the next invoice is quicker. Nothing is uploaded.</p>
            </div>
          )}
        </section>

        {/* Invoice + buyer */}
        <section className="panel grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
          <h2 className="label sm:col-span-2">Invoice</h2>
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <F label="Invoice no.">
              <input className="field font-mono text-base" value={inv.number} onChange={setIv('number')} />
            </F>
            <F label="Prefix">
              <input
                className="field w-24 font-mono text-base"
                value={p.prefix}
                onChange={(e) => {
                  const prefix = e.target.value;
                  setP({ ...p, prefix });
                  setInv({ ...inv, number: `${prefix}${p.next}` });
                }}
              />
            </F>
          </div>
          <F label="Date">
            <input type="date" className="field text-base" value={inv.date} onChange={setIv('date')} />
          </F>
          <F label="Buyer name" className="sm:col-span-2">
            <input className="field text-base" value={inv.buyer} onChange={setIv('buyer')} />
          </F>
          <F label="Buyer address" className="sm:col-span-2">
            <textarea className="field min-h-14 text-base" value={inv.buyerAddress} onChange={setIv('buyerAddress')} />
          </F>
          <F label="Buyer GSTIN (if registered)" error={gstinError(inv.buyerGstin)}>
            <input className="field font-mono text-base" value={inv.buyerGstin} onChange={setIv('buyerGstin')} maxLength={15} spellCheck={false} autoCapitalize="characters" />
          </F>
          <F label="Buyer state">
            <StateSelect value={inv.buyerState} onChange={(buyerState) => setInv({ ...inv, buyerState, pos: buyerState })} />
          </F>
          <F label="Place of supply" hint={c.inter ? 'Different state from yours → IGST.' : `Same state as yours → CGST + ${c.sgstLabel}.`}>
            <StateSelect value={inv.pos} onChange={(pos) => setInv({ ...inv, pos })} />
          </F>
          <label className="flex items-center gap-2 self-end pb-2 text-sm">
            <input type="checkbox" checked={inv.reverse} onChange={(e) => setInv({ ...inv, reverse: e.target.checked })} className="accent-[var(--color-accent)]" />
            Tax payable on reverse charge
          </label>
        </section>

        {/* Items */}
        <section className="panel p-4 sm:p-5">
          <div className="flex items-center justify-between">
            <h2 className="label">Items</h2>
            <label className="flex items-center gap-2 text-xs text-muted">
              <input type="checkbox" checked={legacy} onChange={(e) => setLegacy(e.target.checked)} className="accent-[var(--color-accent)]" />
              Show old 12% / 28% rates
            </label>
          </div>
          <ul className="mt-3 space-y-3">
            {inv.items.map((it, i) => {
              const line = c.lines.find((l) => l.id === it.id);
              return (
                <li key={it.id} className="rise rounded-xl border border-line p-3">
                  <div className="grid grid-cols-6 gap-2 sm:grid-cols-12">
                    <F label={`Item ${i + 1}`} className="col-span-6 sm:col-span-5">
                      <input className="field text-base" value={it.desc} onChange={(e) => setItem(it.id, { desc: e.target.value })} placeholder="Description" />
                    </F>
                    <F label="HSN/SAC" className="col-span-3 sm:col-span-2">
                      <input className="field font-mono text-base" value={it.hsn} onChange={(e) => setItem(it.id, { hsn: e.target.value.replace(/\D/g, '').slice(0, 8) })} inputMode="numeric" />
                    </F>
                    <F label="GST" className="col-span-3 sm:col-span-2">
                      <select className="field text-base" value={it.gst} onChange={(e) => setItem(it.id, { gst: +e.target.value })}>
                        {(rates.includes(it.gst) ? rates : [...rates, it.gst]).map((r) => (
                          <option key={r} value={r}>
                            {r}%
                          </option>
                        ))}
                      </select>
                    </F>
                    <F label="Qty" className="col-span-2 sm:col-span-1">
                      <input className="field font-mono text-base" value={it.qty} onChange={(e) => setItem(it.id, { qty: e.target.value })} inputMode="decimal" />
                    </F>
                    <F label="Unit" className="col-span-2 sm:col-span-1">
                      <input className="field text-base" value={it.unit} onChange={(e) => setItem(it.id, { unit: e.target.value })} />
                    </F>
                    <F label="Rate ₹" className="col-span-2 sm:col-span-1">
                      <input className="field font-mono text-base" value={it.rate} onChange={(e) => setItem(it.id, { rate: e.target.value })} inputMode="decimal" />
                    </F>
                  </div>
                  <div className="mt-2 flex items-center justify-between text-xs text-muted">
                    <span className="font-mono">{line ? `₹${inr(line.taxable)} + ₹${inr(line.tax)} GST = ₹${inr(paise(line.taxable + line.tax))}` : ' '}</span>
                    {inv.items.length > 1 && (
                      <button className="underline underline-offset-2 hover:text-bad" onClick={() => setInv({ ...inv, items: inv.items.filter((x) => x.id !== it.id) })}>
                        Remove
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          <button className="btn mt-3" onClick={() => setInv({ ...inv, items: [...inv.items, { ...newItem(), gst: inv.items[inv.items.length - 1]?.gst ?? 18 }] })}>
            + Add item
          </button>
        </section>
      </div>

      <aside className="panel h-fit p-4 sm:p-5 lg:sticky lg:top-4">
        <p className="label">Totals</p>
        <dl className="mt-3 space-y-1.5 font-mono text-sm">
          <div className="flex justify-between">
            <dt className="text-muted">Taxable value</dt>
            <dd>₹{inr(c.taxable)}</dd>
          </div>
          {c.inter ? (
            <div className="flex justify-between">
              <dt className="text-muted">IGST</dt>
              <dd>₹{inr(c.igst)}</dd>
            </div>
          ) : (
            <>
              <div className="flex justify-between">
                <dt className="text-muted">CGST</dt>
                <dd>₹{inr(c.cgst)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted">{c.sgstLabel}</dt>
                <dd>₹{inr(c.sgst)}</dd>
              </div>
            </>
          )}
          {c.roundOff !== 0 && (
            <div className="flex justify-between">
              <dt className="text-muted">Round off</dt>
              <dd>
                {c.roundOff > 0 ? '+' : ''}
                {inr(c.roundOff)}
              </dd>
            </div>
          )}
          <div className="flex justify-between border-t border-line pt-2 text-base font-semibold">
            <dt>Total</dt>
            <dd>₹{inr(c.total)}</dd>
          </div>
        </dl>
        <p className="mt-2 text-xs text-muted">{rupeesInWords(c.total)}</p>
        {unprintable && <p className="mt-3 text-sm text-warn">Some letters (e.g. Hindi script) can’t be printed in this PDF and will show as “?”. Use English letters.</p>}
        <button className="btn btn-primary mt-4 w-full py-3 text-base" disabled={!!missing || busy} onClick={download}>
          {busy ? 'Making PDF…' : 'Download invoice (PDF)'}
        </button>
        {missing && <p className="mt-2 text-xs text-muted">Still needed: {missing}.</p>}
        <p className="mt-4 text-xs text-muted">
          This is a tool, not tax advice. GST rates as listed by{' '}
          <a href={gst.source.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-ink">
            CBIC
          </a>{' '}
          (checked {new Date(gst.verified + 'T00:00:00').toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })}); confirm the rate for your goods or service.
        </p>
      </aside>
    </div>
  );
}
