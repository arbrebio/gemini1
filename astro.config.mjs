import { defineConfig } from 'astro/config';
import vercel from '@astrojs/vercel';
import mdx from '@astrojs/mdx';
import sitemap from '@astrojs/sitemap';

// Injects the Tailwind layers into every page, as @astrojs/tailwind used to.
// Tailwind itself runs through PostCSS (postcss.config.mjs).
const tailwindBase = {
  name: 'tailwind-base',
  hooks: {
    'astro:config:setup': ({ injectScript }) => {
      injectScript('page-ssr', `import '/src/styles/tailwind.css';`);
    },
  },
};

export default defineConfig({
  integrations: [
    tailwindBase,
    mdx(),
    sitemap({
      i18n: {
        defaultLocale: 'en',
        locales: {
          en: 'en',
          fr: 'fr',
          es: 'es',
          af: 'af',
        }
      },
      filter: (page) =>
        !page.includes('/newsletter/') &&
        !page.includes('/404') &&
        !page.includes('/500') &&
        !page.includes('/api/') &&
        !page.includes('/admin/') &&
        !page.includes('/sales-agent/') &&
        !page.includes('/terrain/') &&
        !page.includes('/hr/') &&
        !page.includes('/agronomy/') &&
        !page.includes('/careers/portal') &&
        !page.includes('/careers/payslip-view') &&
        !page.includes('/careers/apply'),
      changefreq: 'weekly',
      lastmod: new Date(),
      serialize: (item) => {
        // The server 308-redirects every URL without a trailing slash, so
        // list the final URL (what the canonical tag says) in the sitemap.
        if (!item.url.endsWith('/')) item.url += '/';
        // Pages built for the Côte d'Ivoire French market get top priority.
        if (/\/fr\/(greenhouses|irrigation|substrates|engrais-bio-biostimulants)\//.test(item.url)) {
          item.priority = 0.9;
          item.changefreq = 'weekly';
          return item;
        }
        if (item.url.includes('/blog/')) {
          item.changefreq = 'monthly';
          item.priority = 0.7;
        } else if (/^https:\/\/www\.arbrebio\.com\/((fr|es|af)\/)?$/.test(item.url)) {
          item.priority = 1.0;
          item.changefreq = 'daily';
        } else {
          item.priority = 0.8;
        }
        return item;
      }
    })
  ],
  site: 'https://www.arbrebio.com',
  output: 'static',
  adapter: vercel(),
  // Astro's built-in CSRF origin check rejects multipart form POSTs (careers
  // apply, sales proof uploads) with a plain-text "Cross-site POST form
  // submissions are forbidden" 403 whenever the Origin header differs from the
  // serving host (e.g. apex→www redirects on Vercel). All state-changing API
  // routes authenticate via Bearer tokens or per-record tokens — not ambient
  // cookies — so the origin check adds no CSRF protection here.
  security: {
    checkOrigin: false,
  },
  // Prefetch internal links on hover for near-instant navigation.
  prefetch: {
    prefetchAll: true,
    defaultStrategy: 'hover',
  },
  server: {
    host: true,
    port: 4321
  },
  vite: {
    build: {
      rollupOptions: {
        output: {
          manualChunks: (id) => {
            if (id.includes('node_modules')) {
              if (id.includes('@supabase/supabase-js')) return 'supabase';
              if (id.includes('zod')) return 'zod';
              return 'vendor';
            }
          }
        }
      },
      cssMinify: 'lightningcss',
      minify: 'terser',
      assetsInlineLimit: 2048,
      sourcemap: false,
      reportCompressedSize: false,
      chunkSizeWarningLimit: 400,
      target: 'es2020',
      terserOptions: {
        // Strip noisy dev logging but KEEP console.error/console.warn so
        // server-side API error logging remains observable in production.
        compress: { drop_console: ['log', 'debug', 'info'], drop_debugger: true, passes: 2 },
        mangle: { safari10: true }
      }
    },
    ssr: {},
    optimizeDeps: {
      include: ['@supabase/supabase-js', 'zod']
    },
  },
  compressHTML: true,
  build: {
    inlineStylesheets: 'auto',
    assets: '_assets',
    format: 'directory'
  }
});
