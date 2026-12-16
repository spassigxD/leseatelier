import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { viteStaticCopy } from 'vite-plugin-static-copy';

export default defineConfig({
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
        id: '/',
        name: 'Leseatelier – Dein PDF-Leseplatz',
        short_name: 'Leseatelier',
        description: 'Lies lokale PDF-Dateien wie ein Buch, auch offline.',
        lang: 'de',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        theme_color: '#f5f0e7',
        background_color: '#f5f0e7',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icon-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
});
