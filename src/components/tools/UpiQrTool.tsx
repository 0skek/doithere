import { useEffect, useMemo, useState } from 'react';
import { encode } from 'uqr';
import type { ToolProps } from '../ToolApp';
import { downloadBlob } from '../../lib/files';
import { local } from '../../lib/storage';
import { inrShort } from '../../lib/inr';
import { A4, loadPdfLib } from '../../lib/pdf';

interface Form {
  vpa: string;
  name: string;
  amount: string;
  note: string;
}

const EMPTY: Form = { vpa: '', name: '', amount: '', note: '' };
const VPA = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,63}$/;

// UPI apps expect a literal "@" in pa; everything else is percent-encoded.
const enc = (s: string) => encodeURIComponent(s.trim()).replace(/%40/g, '@');

export function upiUri(f: Form) {
  const am = parseFloat(f.amount);
  const parts = [`pa=${enc(f.vpa)}`, `pn=${enc(f.name)}`];
  if (am > 0) parts.push(`am=${am.toFixed(2)}`);
  parts.push('cu=INR');
  if (f.note.trim()) parts.push(`tn=${enc(f.note)}`);
  return `upi://pay?${parts.join('&')}`;
}

/** QR modules → crisp SVG path (one rect per dark run per row). */
function qrSvg(data: boolean[][], quiet = 4, fg = '#000', bg = '#fff') {
  const n = data.length;
  const size = n + quiet * 2;
  let d = '';
  data.forEach((row, y) => {
    let x = 0;
    while (x < n) {
      if (!row[x]) {
        x++;
        continue;
      }
      const s = x;
      while (x < n && row[x]) x++;
      d += `M${s + quiet} ${y + quiet}h${x - s}v1h${s - x}z`;
    }
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="${bg}"/><path d="${d}" fill="${fg}"/></svg>`;
}

function drawQr(ctx: CanvasRenderingContext2D, data: boolean[][], x: number, y: number, size: number) {
  const n = data.length;
  const m = size / n;
  ctx.fillStyle = '#000';
  data.forEach((row, r) =>
    row.forEach((on, c) => {
      // Snap to whole pixels so neighbouring modules don't leave hairline gaps.
      if (on) ctx.fillRect(Math.floor(x + c * m), Math.floor(y + r * m), Math.ceil(m), Math.ceil(m));
    }),
  );
}

const FONT = '"Bricolage Grotesque Variable", system-ui, sans-serif';

const MONO = 'ui-monospace, Menlo, Consolas, monospace';

/** Largest font size (≤ size) at which `s` fits in `max` px. */
function fitText(ctx: CanvasRenderingContext2D, s: string, max: number, weight: number, size: number, family = FONT) {
  let px = size;
  do {
    ctx.font = `${weight} ${px}px ${family}`;
    px -= 2;
  } while (ctx.measureText(s).width > max && px > 18);
}

/** A5 counter standee at 300 dpi. */
async function standee(f: Form, data: boolean[][]): Promise<HTMLCanvasElement> {
  await Promise.all([document.fonts.load(`700 80px ${FONT}`), document.fonts.load(`500 40px ${FONT}`)]).catch(() => {});
  const W = 1748;
  const H = 2480;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, W, H);

  // Header band
  g.fillStyle = '#16150f';
  g.fillRect(0, 0, W, 430);
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.font = `700 132px ${FONT}`;
  g.fillText('Scan & pay', W / 2, 230);
  g.font = `500 58px ${FONT}`;
  g.fillStyle = '#d9d6cb';
  g.fillText('with any UPI app', W / 2, 330);

  // Payee
  g.fillStyle = '#16150f';
  fitText(g, f.name.trim(), W - 220, 700, 96);
  g.fillText(f.name.trim(), W / 2, 590);

  // QR with quiet zone on a bordered card
  const qs = 1180;
  const qx = (W - qs) / 2;
  const qy = 680;
  g.strokeStyle = '#16150f';
  g.lineWidth = 6;
  g.beginPath();
  g.roundRect(qx - 70, qy - 70, qs + 140, qs + 140, 48);
  g.stroke();
  drawQr(g, data, qx, qy, qs);

  // UPI ID + amount
  let y = qy + qs + 190;
  g.fillStyle = '#16150f';
  fitText(g, f.vpa.trim(), W - 220, 500, 54, MONO);
  g.fillText(f.vpa.trim(), W / 2, y);
  const am = parseFloat(f.amount);
  if (am > 0) {
    y += 130;
    g.font = `700 96px ${FONT}`;
    g.fillText(`₹ ${inrShort(am)}`, W / 2, y);
  }
  if (f.note.trim()) {
    y += 90;
    g.fillStyle = '#6b685c';
    fitText(g, f.note.trim(), W - 220, 500, 52);
    g.fillText(f.note.trim(), W / 2, y);
  }

  g.fillStyle = '#6b685c';
  g.font = `500 40px ${FONT}`;
  g.fillText('Check the name in your app before you pay.', W / 2, H - 90);
  return c;
}

const toBlob = (c: HTMLCanvasElement) => new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Export failed'))), 'image/png'));

function Field({ label, hint, error, ...p }: { label: string; hint?: string; error?: string | null } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="block">
      <span className="label mb-1.5 block">{label}</span>
      <input {...p} className={`field text-base ${error ? 'border-bad' : ''}`} aria-invalid={!!error} />
      {error ? <span className="mt-1 block text-xs text-bad">{error}</span> : hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

export default function UpiQrTool(_: ToolProps) {
  const [f, setF] = useState<Form>(() => local.get('upi', EMPTY));
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => local.set('upi', f), [f]);

  const vpaOk = VPA.test(f.vpa.trim());
  const amount = parseFloat(f.amount);
  const amountOk = !f.amount.trim() || (amount > 0 && amount < 1e7 && /^\d+(\.\d{1,2})?$/.test(f.amount.trim()));
  const ready = vpaOk && f.name.trim().length > 0 && amountOk;
  const uri = upiUri(f);

  const qr = useMemo(() => (ready ? encode(uri, { ecc: 'M', border: 0 }) : null), [ready, uri]);
  const svg = useMemo(() => (qr ? qrSvg(qr.data) : null), [qr]);
  const svgUrl = useMemo(() => (svg ? `data:image/svg+xml;utf8,${encodeURIComponent(svg)}` : null), [svg]);

  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const base = `upi-qr-${f.vpa.split('@')[0].replace(/[^a-z0-9]+/gi, '-').toLowerCase() || 'code'}`;

  const run = (label: string, fn: () => Promise<void>) => async () => {
    setBusy(label);
    try {
      await fn();
    } finally {
      setBusy(null);
    }
  };

  const pngQr = run('png', async () => {
    const n = qr!.data.length + 8;
    const scale = Math.ceil(1024 / n);
    const c = document.createElement('canvas');
    c.width = c.height = n * scale;
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    drawQr(g, qr!.data, 4 * scale, 4 * scale, qr!.data.length * scale);
    downloadBlob(await toBlob(c), `${base}.png`);
  });

  const standeePng = run('standee', async () => downloadBlob(await toBlob(await standee(f, qr!.data)), `${base}-standee.png`));

  const standeePdf = run('pdf', async () => {
    const { PDFDocument } = await loadPdfLib();
    const png = await (await toBlob(await standee(f, qr!.data))).arrayBuffer();
    const doc = await PDFDocument.create();
    // A5 page, but printed on A4 is the common case: centre an A5 standee on A4.
    const page = doc.addPage([A4.w, A4.h]);
    const img = await doc.embedPng(png);
    const w = A4.w * (148 / 210);
    const h = w * (img.height / img.width);
    page.drawImage(img, { x: (A4.w - w) / 2, y: (A4.h - h) / 2, width: w, height: h });
    doc.setTitle(`UPI QR — ${f.name.trim()}`);
    downloadBlob(new Blob([(await doc.save()) as BlobPart], { type: 'application/pdf' }), `${base}-standee.pdf`);
  });

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
      <form className="panel space-y-4 p-4 sm:p-5" onSubmit={(e) => e.preventDefault()} onBlur={() => setTouched(true)}>
        <Field
          label="UPI ID"
          placeholder="yourname@okbank"
          value={f.vpa}
          onChange={set('vpa')}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          inputMode="email"
          error={touched && f.vpa && !vpaOk ? 'That doesn’t look like a UPI ID (name@bank).' : null}
          hint="Find it in your UPI app under your profile."
        />
        <Field label="Name on the account" placeholder="Sharma General Store" value={f.name} onChange={set('name')} autoComplete="name" hint="Payers see this before they pay." />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Fixed amount (optional)"
            placeholder="Leave empty to let them type it"
            value={f.amount}
            onChange={set('amount')}
            inputMode="decimal"
            error={!amountOk ? 'Use a number like 250 or 99.50.' : null}
          />
          <Field label="Note (optional)" placeholder="e.g. Invoice 1042" value={f.note} onChange={set('note')} maxLength={50} />
        </div>
        <p className="text-xs text-muted">
          Saved on this device only, for next time.{' '}
          <button type="button" className="underline underline-offset-2 hover:text-ink" onClick={() => (setF(EMPTY), local.remove('upi'))}>
            Clear
          </button>
        </p>
      </form>

      <aside className="panel h-fit p-4 sm:p-5">
        <div className="mx-auto grid aspect-square w-full max-w-[300px] place-items-center rounded-xl border border-line bg-white p-3">
          {svgUrl ? <img key={uri} src={svgUrl} alt={`UPI QR code for ${f.vpa}`} className="pop h-full w-full [image-rendering:pixelated]" /> : <p className="px-6 text-center text-sm text-[#6b685c]">Enter your UPI ID and name to see the QR.</p>}
        </div>
        {ready && (
          <>
            <p className="mt-3 text-center font-medium">{f.name.trim()}</p>
            <p className="text-center font-mono text-xs text-muted">
              {f.vpa.trim()}
              {amount > 0 && ` · ₹${inrShort(amount)}`}
            </p>
          </>
        )}
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button className="btn btn-primary col-span-2 py-2.5" disabled={!ready || !!busy} onClick={standeePdf}>
            {busy === 'pdf' ? 'Making…' : 'Shop standee (PDF)'}
          </button>
          <button className="btn" disabled={!ready || !!busy} onClick={pngQr}>
            QR .png
          </button>
          <button className="btn" disabled={!ready} onClick={() => downloadBlob(new Blob([svg!], { type: 'image/svg+xml' }), `${base}.svg`)}>
            QR .svg
          </button>
          <button className="btn col-span-2" disabled={!ready || !!busy} onClick={standeePng}>
            {busy === 'standee' ? 'Making…' : 'Standee as image (.png)'}
          </button>
        </div>
        {ready && (
          <p className="mt-4 text-xs text-muted">
            Scan it with your own UPI app and check the name before you print. On a phone,{' '}
            <a href={uri} className="underline underline-offset-2 hover:text-ink">
              open the link
            </a>{' '}
            to test it.
          </p>
        )}
      </aside>
    </div>
  );
}
