import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const DESCRIPTION = 'Werkblick opens STEP, STL and 3MF files in the browser and measures them: holes, lengths, distances, angles, wall thickness, sections and volume. '
  + 'A technical 3D CAD viewer with measuring tools; files are evaluated locally in the browser.';

// `--mode browser` builds the edition without a server.
export default defineConfig(({ mode }) => {
  const browser = mode === 'browser';
  return {
    plugins: [react(), browser && {
      name: 'browser-page',
      transformIndexHtml: (html: string) => html.replace('</title>', `</title>\n    <meta name="description" content="${DESCRIPTION}" />`),
    }],
    base: browser ? './' : '/',
    resolve: { alias: { '#backend': fileURLToPath(new URL(`./src/backend/${browser ? 'browser' : 'server'}.ts`, import.meta.url)) } },
    build: { chunkSizeWarningLimit: 1500, outDir: browser ? 'dist-browser' : 'dist', modulePreload: { polyfill: false } },
    // Development: run `werkblick --server --port 7413` next to `npm run dev`.
    server: { proxy: { '/api': { target: 'http://127.0.0.1:7413', changeOrigin: true, headers: { origin: 'http://127.0.0.1:7413' } } } },
  };
});
