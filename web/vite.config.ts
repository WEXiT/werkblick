import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const DESCRIPTION = 'Werkblick öffnet STEP-, STL- und 3MF-Dateien im Browser und misst sie: Bohrungen, Längen, Abstände, Winkel, Wandstärken, Schnitte und Volumen. '
  + 'Ein technischer 3D-CAD-Viewer mit Messwerkzeugen; Dateien werden lokal im Browser ausgewertet.';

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
