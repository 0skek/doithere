import { useMemo, useState } from 'react';
import { encode } from 'uqr';
import { Segmented, Slider } from '../controls';
import type { ToolProps } from '../ToolApp';
import { downloadBlob } from '../../lib/files';
import { contrast, drawQr, luminance, qrSvg } from '../../lib/qr';

type Kind = 'link' | 'text' | 'wifi' | 'contact' | 'email';
type Ecc = 'L' | 'M' | 'Q' | 'H';

interface Form {
  link: string;
  text: string;
  ssid: string;
  password: string;
  security: 'WPA' | 'WEP' | 'nopass';
  hidden: boolean;
  first: string;
  last: string;
  phone: string;
  email: string;
  org: string;
  site: string;
  to: string;
  subject: string;
  body: string;
}

const EMPTY: Form = {
  link: '',
  text: '',
  ssid: '',
  password: '',
  security: 'WPA',
  hidden: false,
  first: '',
  last: '',
  phone: '',
  email: '',
  org: '',
  site: '',
  to: '',
  subject: '',
  body: '',
};

// Wi-Fi QR strings escape \ ; , " : with a backslash.
const wifiEsc = (s: string) => s.replace(/([\\;,":])/g, '\\$1');
// vCard text values escape \ , ; and newlines.
const vEsc = (s: string) => s.trim().replace(/([\\,;])/g, '\\$1').replace(/\r?\n/g, '\\n');

/** The text the QR holds, or null when the form isn't filled enough. */
export function payload(kind: Kind, f: Form): string | null {
  switch (kind) {
    case 'link': {
      const t = f.link.trim();
      if (!t) return null;
      return /^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`;
    }
    case 'text':
      return f.text.trim() ? f.text : null;
    case 'wifi':
      if (!f.ssid) return null;
      return `WIFI:T:${f.security};S:${wifiEsc(f.ssid)};${f.security === 'nopass' ? '' : `P:${wifiEsc(f.password)};`}${f.hidden ? 'H:true;' : ''};`;
    case 'contact': {
      if (!f.first.trim() && !f.last.trim() && !f.org.trim()) return null;
      const lines = ['BEGIN:VCARD', 'VERSION:3.0', `N:${vEsc(f.last)};${vEsc(f.first)};;;`, `FN:${vEsc(`${f.first} ${f.last}`) || vEsc(f.org)}`];
      if (f.org.trim()) lines.push(`ORG:${vEsc(f.org)}`);
      if (f.phone.trim()) lines.push(`TEL;TYPE=CELL:${f.phone.replace(/[^\d+]/g, '')}`);
      if (f.email.trim()) lines.push(`EMAIL:${f.email.trim()}`);
      if (f.site.trim()) lines.push(`URL:${vEsc(f.site)}`);
      lines.push('END:VCARD');
      return lines.join('\r\n');
    }
    case 'email': {
      if (!f.to.trim()) return null;
      const q = [f.subject.trim() && `subject=${encodeURIComponent(f.subject.trim())}`, f.body.trim() && `body=${encodeURIComponent(f.body)}`].filter(Boolean);
      return `mailto:${f.to.trim()}${q.length ? `?${q.join('&')}` : ''}`;
    }
  }
}

function Field({ label, hint, ...p }: { label: string; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="block">
      <span className="label mb-1.5 block">{label}</span>
      <input {...p} className="field text-base" />
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

const toBlob = (c: HTMLCanvasElement) => new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Export failed'))), 'image/png'));

const ECC_WORD: Record<Ecc, string> = { L: 'Smallest code', M: 'Balanced', Q: 'Sturdy', H: 'Survives a logo or damage' };

export default function QrCodeTool(_: ToolProps) {
  const [kind, setKind] = useState<Kind>('link');
  // Kept in memory only: a Wi-Fi password shouldn't sit in local storage.
  const [f, setF] = useState<Form>(EMPTY);
  const [ecc, setEcc] = useState<Ecc>('M');
  const [fg, setFg] = useState('#000000');
  const [bg, setBg] = useState('#ffffff');
  const [clear, setClear] = useState(false);
  const [px, setPx] = useState(1024);

  const data = payload(kind, f);
  const qr = useMemo(() => {
    if (!data) return null;
    try {
      return encode(data, { ecc, border: 0 });
    } catch {
      return 'too-long' as const;
    }
  }, [data, ecc]);
  const ok = qr && qr !== 'too-long' ? qr : null;
  const back = clear ? 'transparent' : bg;
  const svg = useMemo(() => (ok ? qrSvg(ok.data, 4, fg, back) : null), [ok, fg, back]);
  const svgUrl = useMemo(() => (svg ? `data:image/svg+xml;utf8,${encodeURIComponent(svg)}` : null), [svg]);

  const ratio = contrast(fg, bg);
  const inverted = luminance(fg) > luminance(bg);
  const warn = inverted
    ? 'Light code on a dark background: many phone cameras can’t read that. Swap the colours.'
    : ratio < 4
      ? 'The colours are too close. Scanners need a dark code on a light background.'
      : clear
        ? 'Transparent: put it on a light, plain background, or it won’t scan.'
        : null;

  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setF({ ...f, [k]: e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value });

  const name = `qr-${kind}`;
  const png = async () => {
    const n = ok!.data.length + 8;
    const scale = Math.max(1, Math.round(px / n));
    const c = document.createElement('canvas');
    c.width = c.height = n * scale;
    const g = c.getContext('2d')!;
    if (!clear) {
      g.fillStyle = bg;
      g.fillRect(0, 0, c.width, c.height);
    }
    drawQr(g, ok!.data, 4 * scale, 4 * scale, ok!.data.length * scale, fg);
    downloadBlob(await toBlob(c), `${name}.png`);
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
      <div className="space-y-4">
        <form className="panel space-y-4 p-4 sm:p-5" onSubmit={(e) => e.preventDefault()}>
          <Segmented
            label="What goes in the code"
            value={kind}
            onChange={setKind}
            options={[
              ['link', 'Link'],
              ['wifi', 'Wi-Fi'],
              ['contact', 'Contact'],
              ['email', 'Email'],
              ['text', 'Text'],
            ]}
          />
          <div key={kind} className="fade-in space-y-4">
            {kind === 'link' && <Field label="Web address" placeholder="example.com/menu" value={f.link} onChange={set('link')} inputMode="url" autoCapitalize="none" spellCheck={false} hint="https:// is added if you leave it out." />}
            {kind === 'text' && (
              <label className="block">
                <span className="label mb-1.5 block">Text</span>
                <textarea className="field min-h-32 text-base" value={f.text} onChange={set('text')} maxLength={1200} placeholder="Anything people should read after scanning." />
              </label>
            )}
            {kind === 'wifi' && (
              <>
                <Field label="Network name (SSID)" value={f.ssid} onChange={set('ssid')} autoCapitalize="none" spellCheck={false} placeholder="Home-5G" />
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block">
                    <span className="label mb-1.5 block">Security</span>
                    <select className="field text-base" value={f.security} onChange={set('security')}>
                      <option value="WPA">WPA / WPA2 / WPA3</option>
                      <option value="WEP">WEP (old)</option>
                      <option value="nopass">None (open network)</option>
                    </select>
                  </label>
                  {f.security !== 'nopass' && <Field label="Password" value={f.password} onChange={set('password')} autoCapitalize="none" autoComplete="off" spellCheck={false} />}
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" className="h-4 w-4 accent-[var(--color-accent)]" checked={f.hidden} onChange={set('hidden')} />
                  Hidden network
                </label>
                <p className="text-xs text-muted">Guests point their camera at it and join without typing. The password is kept only on this page and never saved.</p>
              </>
            )}
            {kind === 'contact' && (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="First name" value={f.first} onChange={set('first')} autoComplete="given-name" />
                  <Field label="Last name" value={f.last} onChange={set('last')} autoComplete="family-name" />
                  <Field label="Mobile" value={f.phone} onChange={set('phone')} inputMode="tel" autoComplete="tel" placeholder="+91 98765 43210" />
                  <Field label="Email" value={f.email} onChange={set('email')} inputMode="email" autoComplete="email" autoCapitalize="none" />
                  <Field label="Company" value={f.org} onChange={set('org')} autoComplete="organization" />
                  <Field label="Website" value={f.site} onChange={set('site')} inputMode="url" autoCapitalize="none" />
                </div>
                <p className="text-xs text-muted">Scanning offers to save you as a contact: handy on a visiting card.</p>
              </>
            )}
            {kind === 'email' && (
              <>
                <Field label="Send to" value={f.to} onChange={set('to')} inputMode="email" autoCapitalize="none" spellCheck={false} placeholder="hello@example.com" />
                <Field label="Subject (optional)" value={f.subject} onChange={set('subject')} />
                <label className="block">
                  <span className="label mb-1.5 block">Message (optional)</span>
                  <textarea className="field min-h-24 text-base" value={f.body} onChange={set('body')} />
                </label>
              </>
            )}
          </div>
        </form>
        <details className="panel group p-4 sm:p-5">
          <summary className="flex cursor-pointer list-none items-center justify-between font-medium">
            Colours & sturdiness
            <span aria-hidden="true" className="font-mono text-muted transition-transform group-open:rotate-45">
              +
            </span>
          </summary>
          <div className="mt-4 space-y-5">
            <div className="grid grid-cols-2 gap-4">
              <label className="block">
                <span className="label mb-1.5 block">Code colour</span>
                <span className="field flex items-center gap-2 py-1.5">
                  <input type="color" value={fg} onChange={(e) => setFg(e.target.value)} className="h-8 w-10 cursor-pointer rounded border-0 bg-transparent p-0" />
                  <span className="font-mono text-xs uppercase">{fg}</span>
                </span>
              </label>
              <label className="block">
                <span className="label mb-1.5 block">Background</span>
                <span className={`field flex items-center gap-2 py-1.5 ${clear ? 'opacity-50' : ''}`}>
                  <input type="color" value={bg} disabled={clear} onChange={(e) => setBg(e.target.value)} className="h-8 w-10 cursor-pointer rounded border-0 bg-transparent p-0" />
                  <span className="font-mono text-xs uppercase">{clear ? 'none' : bg}</span>
                </span>
              </label>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="h-4 w-4 accent-[var(--color-accent)]" checked={clear} onChange={(e) => setClear(e.target.checked)} />
              Transparent background
            </label>
            <Segmented
              label="Error correction"
              value={ecc}
              onChange={setEcc}
              options={[
                ['L', 'L 7%'],
                ['M', 'M 15%'],
                ['Q', 'Q 25%'],
                ['H', 'H 30%'],
              ]}
            />
            <p className="-mt-3 text-xs text-muted">{ECC_WORD[ecc]}. Higher keeps scanning when part of the code is scratched or covered, but adds more squares.</p>
          </div>
        </details>
      </div>

      <aside className="panel h-fit p-4 sm:p-5 lg:sticky lg:top-6">
        <div
          className="mx-auto grid aspect-square w-full max-w-[300px] place-items-center rounded-xl border border-line p-3"
          style={{ background: clear ? 'repeating-conic-gradient(#e6e3d8 0 25%, #fff 0 50%) 0 0 / 16px 16px' : bg }}
        >
          {svgUrl ? (
            <img key={svg} src={svgUrl} alt="Your QR code" className="pop h-full w-full [image-rendering:pixelated]" />
          ) : (
            <p className="px-6 text-center text-sm text-[#6b685c] [text-wrap:balance]">
              {qr === 'too-long' ? 'That’s more than one QR code can hold. Shorten it, or lower error correction.' : 'Fill in the form to see your QR code.'}
            </p>
          )}
        </div>
        {ok && (
          <p className="mt-3 text-center font-mono text-xs tabular-nums text-muted">
            {ok.data.length}×{ok.data.length} squares · {data!.length} characters
          </p>
        )}
        {warn && ok && <p className="pop mt-3 rounded-lg border border-warn/40 p-2.5 text-xs text-warn">{warn}</p>}
        <div className="mt-4">
          <Slider label="PNG size" value={px} min={256} max={2048} step={64} suffix=" px" onChange={setPx} />
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button className="btn btn-primary py-2.5" disabled={!ok} onClick={png}>
            Download PNG
          </button>
          <button className="btn py-2.5" disabled={!ok} onClick={() => downloadBlob(new Blob([svg!], { type: 'image/svg+xml' }), `${name}.svg`)}>
            SVG (for print)
          </button>
        </div>
        {ok && <p className="mt-4 text-xs text-muted">Scan it with your own phone before you print or share it.</p>}
      </aside>
    </div>
  );
}
