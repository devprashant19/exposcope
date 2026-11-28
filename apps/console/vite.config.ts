/**
 * @module console/vite.config
 * What: Vite build + dev-server config for the Exposcope Console (apps/console).
 * Why: `pnpm --filter console dev` serves the SPA on :4793 and proxies the JSON API, run artifacts
 *      (/runs/...) and the live SSE relay to a running `exposcope ui` server (default :4791), so the
 *      console always reads the same real `.exposcope/runs` data in dev and in production.
 *      A tiny inline plugin preloads the critical font files (Plex Sans 400 and Plex Mono 500, latin) so the hero's first
 *      frame paints with the right metrics; @fontsource already declares `font-display: swap`.
 * Data source: none directly; everything is fetched from `exposcope ui` (packages/cli/src/ui.ts).
 */
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const uiServer = process.env.EXPOSCOPE_UI_URL ?? 'http://127.0.0.1:4791';

function preloadCriticalFont(): Plugin {
  return {
    name: 'exposcope-preload-critical-font',
    apply: 'build',
    transformIndexHtml(html, ctx) {
      const files = Object.keys(ctx.bundle ?? {}).filter((f) =>
        /(ibm-plex-sans-latin-400-normal|ibm-plex-mono-latin-500-normal)-[^/]*\.woff2$/.test(f),
      );
      if (files.length === 0) return html;
      return {
        html,
        tags: files.map((file) => ({
          tag: 'link',
          attrs: {
            rel: 'preload',
            href: `/${file}`,
            as: 'font',
            type: 'font/woff2',
            crossorigin: '',
          },
          injectTo: 'head' as const,
        })),
      };
    },
  };
}

export default defineConfig({
  plugins: [react(), preloadCriticalFont()],
  base: '/',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 900,
  },
  server: {
    port: 4793,
    strictPort: true,
    proxy: {
      '/api': { target: uiServer, changeOrigin: true },
      '/runs': { target: uiServer, changeOrigin: true },
    },
  },
});
