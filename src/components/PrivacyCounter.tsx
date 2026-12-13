import { useEffect, useState } from 'react';

/**
 * Counts bytes the page sends in request bodies (fetch, XHR, sendBeacon).
 * Downloads - the page, codecs, AI models - have no body and don't count.
 * Shown in the header so anyone can check the no-upload claim for themselves.
 */
let sent = 0;
const listeners = new Set<(n: number) => void>();
let patched = false;

function bodySize(body: unknown): number {
  if (!body) return 0;
  if (typeof body === 'string') return new Blob([body]).size;
  if (body instanceof Blob) return body.size;
  if (body instanceof ArrayBuffer) return body.byteLength;
  if (ArrayBuffer.isView(body)) return body.byteLength;
  if (body instanceof URLSearchParams) return new Blob([body.toString()]).size;
  if (body instanceof FormData) {
    let n = 0;
    body.forEach((v) => (n += typeof v === 'string' ? v.length : v.size));
    return n;
  }
  return 0;
}

function record(n: number) {
  if (!n) return;
  sent += n;
  listeners.forEach((l) => l(sent));
}

function patch() {
  if (patched) return;
  patched = true;
  const f = window.fetch;
  window.fetch = function (input: RequestInfo | URL, init?: RequestInit) {
    record(bodySize(init?.body));
    return f.call(this, input, init);
  };
  const xhrSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (body?: Document | XMLHttpRequestBodyInit | null) {
    record(bodySize(body));
    return xhrSend.call(this, body as XMLHttpRequestBodyInit | null);
  };
  const beacon = navigator.sendBeacon?.bind(navigator);
  if (beacon) navigator.sendBeacon = (url, data) => (record(bodySize(data)), beacon(url, data));
}

export default function PrivacyCounter() {
  const [n, setN] = useState(0);
  useEffect(() => {
    patch();
    setN(sent);
    listeners.add(setN);
    return () => void listeners.delete(setN);
  }, []);

  return (
    <a
      href="/privacy"
      title="Bytes this page has sent anywhere since it opened. Your files are processed on this device."
      className="hidden items-center gap-2 rounded-full border border-line px-3 py-1 font-mono text-[11px] text-muted hover:border-ink hover:text-ink sm:inline-flex"
    >
      <span className={`h-1.5 w-1.5 rounded-full ${n === 0 ? 'bg-good' : 'bg-bad'}`} />
      {n === 0 ? '0 bytes uploaded' : `${n} bytes sent`}
    </a>
  );
}
