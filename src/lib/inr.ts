/** Indian-number helpers: 1,23,45,678.00 and "Rupees One Crore Twenty-Three Lakh ...". */

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function belowHundred(n: number): string {
  if (n < 20) return ONES[n];
  return TENS[Math.floor(n / 10)] + (n % 10 ? '-' + ONES[n % 10] : '');
}

function belowThousand(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  return [h ? `${ONES[h]} Hundred` : '', r ? belowHundred(r) : ''].filter(Boolean).join(' ');
}

/** Whole number in words, Indian grouping (thousand, lakh, crore). */
export function wordsIndian(n: number): string {
  n = Math.floor(Math.abs(n));
  if (n === 0) return 'Zero';
  const crore = Math.floor(n / 1e7);
  const lakh = Math.floor((n % 1e7) / 1e5);
  const thousand = Math.floor((n % 1e5) / 1e3);
  const rest = n % 1e3;
  return [
    // Above 99 crore, the crore count itself is spelled out the same way ("One Hundred Crore").
    crore ? `${wordsIndian(crore)} Crore` : '',
    lakh ? `${belowHundred(lakh)} Lakh` : '',
    thousand ? `${belowHundred(thousand)} Thousand` : '',
    rest ? belowThousand(rest) : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/** "Rupees Twelve Thousand Five Hundred and Fifty Paise Only" */
export function rupeesInWords(amount: number): string {
  const paise = Math.round(Math.abs(amount) * 100);
  const r = Math.floor(paise / 100);
  const p = paise % 100;
  return `Rupees ${wordsIndian(r)}${p ? ` and ${belowHundred(p)} Paise` : ''} Only`;
}

const fmt2 = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt0 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });

/** 1,23,456.00 */
export const inr = (n: number) => fmt2.format(n);
/** 1,23,456 (decimals only when present) */
export const inrShort = (n: number) => fmt0.format(n);

/** Round to paise, avoiding 1.005 -> 1.00 float surprises. */
export const paise = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
