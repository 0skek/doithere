// Share images (og:image), rendered at build time: satori lays out the card as SVG,
// resvg turns it into a PNG. One per page, 1200x630, the size every network crops to.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';

const require = createRequire(import.meta.url);
const font = (weight: number) =>
  readFileSync(require.resolve(`@fontsource/bricolage-grotesque/files/bricolage-grotesque-latin-${weight}-normal.woff`));
const FONTS = [
  { name: 'Bricolage', data: font(400), weight: 400 as const, style: 'normal' as const },
  { name: 'Bricolage', data: font(700), weight: 700 as const, style: 'normal' as const },
];

// The site's dark theme (src/styles/global.css).
const INK = '#12120f';
const CARD = '#1a1a16';
const TEXT = '#eceadf';
const MUTED = '#9a978a';
const LINE = '#2e2d27';

type Node = { type: string; props: Record<string, unknown> };
const h = (type: string, style: Record<string, unknown>, ...children: (Node | string)[]): Node => ({
  type,
  props: { style: { display: 'flex', ...style }, children: children.length === 1 ? children[0] : children },
});

export interface OgCard {
  /** Small caps line above the title, e.g. "PDF tool". */
  eyebrow: string;
  title: string;
  summary: string;
}

export async function renderOg({ eyebrow, title, summary }: OgCard): Promise<Buffer> {
  // Long names step down so they stay on two lines.
  const titleSize = title.length > 34 ? 68 : title.length > 22 ? 80 : 92;
  const pill = (text: string) =>
    h('div', { padding: '10px 20px', border: `2px solid ${LINE}`, borderRadius: 999, color: TEXT, fontSize: 24, backgroundColor: CARD }, text);

  const tree = h(
    'div',
    { width: 1200, height: 630, boxSizing: 'border-box', flexDirection: 'column', justifyContent: 'space-between', paddingTop: 64, paddingBottom: 64, paddingLeft: 72, paddingRight: 72, backgroundColor: INK, fontFamily: 'Bricolage', color: TEXT },
    h(
      'div',
      { alignItems: 'center', justifyContent: 'space-between' },
      h(
        'div',
        { alignItems: 'center', gap: 18 },
        h('div', { width: 52, height: 52, borderRadius: 12, backgroundColor: TEXT, color: INK, alignItems: 'center', justifyContent: 'center', fontSize: 24, fontWeight: 700 }, '[ ]'),
        h('div', { fontSize: 34, fontWeight: 700, letterSpacing: -0.8 }, 'DoItHere'),
      ),
      // Uppercased here: satori measures text before text-transform, so the CSS way overflows.
      h('div', { fontSize: 22, color: MUTED, letterSpacing: 3 }, eyebrow.toUpperCase()),
    ),
    h(
      'div',
      { flexDirection: 'column', gap: 22, maxWidth: 1000 },
      h('div', { fontSize: titleSize, fontWeight: 700, lineHeight: 1.04, letterSpacing: -titleSize * 0.035 }, title),
      h('div', { fontSize: 34, color: MUTED, lineHeight: 1.35, maxWidth: 940 }, summary),
    ),
    h(
      'div',
      { alignItems: 'center', justifyContent: 'space-between' },
      h('div', { gap: 12 }, pill('No upload'), pill('No sign-up'), pill('Free')),
      h('div', { fontSize: 26, color: MUTED }, 'doithere.site'),
    ),
  );

  const svg = await satori(tree as never, { width: 1200, height: 630, fonts: FONTS });
  return new Resvg(svg, { fitTo: { mode: 'width', value: 1200 } }).render().asPng();
}
