import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { viteStaticCopy } from 'vite-plugin-static-copy';

export default defineConfig(({ mode }) => {
  const base = mode === 'github-pages' ? '/leseatelier/' : '/';
  return {
    base,
    plugins: [
      react(),
      viteStaticCopy({
        targets: ['cmaps', 'standard_fonts', 'wasm', 'iccs'].map((directory) => ({
          src: `node_modules/pdfjs-dist/${directory}/*`,
          dest: `pdfjs/${directory}`,
          rename: { stripBase: true },
        })),
      }),
      VitePWA({
        registerType: 'autoUpdate',
        workbox: {
          globPatterns: ['**/*.{html,js,mjs,css,svg,png,pdf,woff2,bcmap,ttf,pfb,wasm,icc}'],
          maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
          cleanupOutdatedCaches: true,
          navigateFallbackDenylist: [/^\/__cursor\//],
        },
        manifest: {
          id: base,
          name: 'Leseatelier – Dein PDF-Leseplatz',
          short_name: 'Leseatelier',
          description: 'Lies lokale PDF-Dateien wie ein Buch, auch offline.',
          lang: 'de',
          start_url: base,
          scope: base,
          display: 'standalone',
          theme_color: '#f6f5f1',
          background_color: '#f6f5f1',
          icons: [
            { src: `${base}icon-192.png`, sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: `${base}icon-512.png`, sizes: '512x512', type: 'image/png', purpose: 'any' },
            { src: `${base}icon-maskable.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
      }),
    ],
  };
});
