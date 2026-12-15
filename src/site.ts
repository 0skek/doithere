export const SITE = {
  name: 'DoItHere',
  /** Ways people type the brand into a search box. Feeds WebSite.alternateName so Google ties them to this site. */
  alternateNames: ['Do It Here', 'doithere', 'doithere.site'],
  tagline: "Don't upload it. DoItHere.",
  /**
   * Profiles that belong to this site. Feeds Organization.sameAs, which helps Google
   * tell this DoItHere apart from other sites with a similar name. Add social profiles here.
   */
  sameAs: ['https://github.com/0skek/doithere'],
  description:
    'Free, private file tools that run entirely in your browser. Compress, resize, remove backgrounds, merge and compress PDFs, exam photo sizes, document scans, GST invoices and more — no uploads, no sign-up, no limits.',
} as const;

/**
 * The public URL path for a built page. With `build.format: 'file'` Astro reports
 * paths like /compress-image.html and /index.html, but Cloudflare Pages serves
 * (and 308-redirects to) /compress-image and /. A canonical pointing at the
 * redirecting .html URL tells Google the real page lives elsewhere.
 */
export function canonicalPath(pathname: string): string {
  const p = pathname.replace(/\/index\.html$/, '/').replace(/\.html$/, '');
  return p === '' ? '/' : p;
}
