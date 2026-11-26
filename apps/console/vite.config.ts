/**
 * @module console/vite.config
 * What: Vite build + dev-server config for the Exposcope Console (apps/console).
 * Why: `pnpm --filter console dev` serves the SPA on :4793 and proxies the JSON API, run artifacts
 *      (/runs/...) and the live SSE relay to a running `exposcope ui` server (default :4791), so the
 *      console always reads the same real `.exposcope/runs` data in dev and in production.
 *      A tiny inline plugin preloads the one critical font file (Inter 400, latin) so the hero's first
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
      const file = Object.keys(ctx.bundle ?? {}).find((f) => /inter-latin-400-normal-[^/]*\.woff2$/.test(f));
      if (!file) return html;
      return {
        html,
        tags: [
          {
            tag: 'link',
            attrs: { rel: 'preload', href: `/${file}`, as: 'font', type: 'font/woff2', crossorigin: '' },
            injectTo: 'head',
          },
        ],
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
