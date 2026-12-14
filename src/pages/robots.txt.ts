import type { APIRoute } from 'astro';

// Without this file Cloudflare Pages answered /robots.txt with the home page's HTML,
// so crawlers never saw the sitemap line.
export const GET: APIRoute = ({ site }) =>
  new Response(`User-agent: *\nAllow: /\n\nSitemap: ${new URL('/sitemap-index.xml', site)}\n`, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
