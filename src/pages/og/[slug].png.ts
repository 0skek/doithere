// Builds /og/<page>.png for every page that has its own share image.
// Pages pick theirs up through Base.astro's ogImage prop (ogImagePath below).
import type { APIRoute, GetStaticPaths } from 'astro';
import { renderOg, type OgCard } from '../../lib/og';
import { TOOLS, type Category } from '../../tools/registry';
import { EXAMS } from '../../lib/exam';

const EYEBROW: Record<Category, string> = {
  ai: 'AI · runs on your device',
  image: 'Image tool',
  pdf: 'PDF tool',
  india: 'India · forms & exams',
};

export const getStaticPaths: GetStaticPaths = () => {
  const cards: { slug: string; card: OgCard }[] = [
    {
      slug: 'home',
      card: {
        eyebrow: 'Private file tools',
        title: 'File tools that never see your files.',
        summary: 'Compress, convert, remove backgrounds, merge and sign PDFs. All in your browser.',
      },
    },
    ...TOOLS.map((t) => ({ slug: t.slug, card: { eyebrow: EYEBROW[t.category], title: t.name, summary: t.summary } })),
    ...EXAMS.map((e) => {
      const p = e.docs.photo!;
      const s = e.docs.signature;
      return {
        slug: `${e.id}-photo-resize`,
        card: {
          eyebrow: 'Exam photo size',
          title: `${e.short} photo & signature`,
          summary: `Photo ${p.minKb}–${p.maxKb} KB${p.dims !== 'free' ? ` at ${p.w}×${p.h} px` : ''}${s ? `, signature ${s.minKb}–${s.maxKb} KB` : ''}. Resized and checked in your browser.`,
        },
      };
    }),
  ];
  return cards.map(({ slug, card }) => ({ params: { slug }, props: { card } }));
};

export const GET: APIRoute = async ({ props }) =>
  new Response(new Uint8Array(await renderOg((props as { card: OgCard }).card)), { headers: { 'Content-Type': 'image/png' } });
