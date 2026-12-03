import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import sitemap from '@astrojs/sitemap';
import tailwindcss from '@tailwindcss/vite';

// Sitemap + canonical URLs use SITE_URL.
const SITE_URL = process.env.SITE_URL ?? 'https://doithere.site';

export default defineConfig({
  site: SITE_URL,
  trailingSlash: 'never',
  build: { format: 'file' },
  integrations: [react(), sitemap()],
  vite: {
    plugins: [tailwindcss()],
    worker: { format: 'es' },
    // WASM codec packages load their .wasm via import.meta.url; pre-bundling breaks that.
    optimizeDeps: {
      exclude: [
        '@jsquash/jpeg',
        '@jsquash/webp',
        '@jsquash/avif',
        '@jsquash/png',
        '@jsquash/oxipng',
        '@huggingface/transformers',
      ],
    },
  },
});
