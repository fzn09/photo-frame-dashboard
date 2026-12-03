import { defineConfig } from 'vite';
import { buildInfo } from './build-info.js';

const BUILD = buildInfo();

// The wall tablet runs Android WebView 106 — keep JS output within Chromium 106.
// CSS targets chrome61 on purpose: the tablet's WebView rejects 4/8-digit hex colours (#0000,
// #ffffffbf) even though Chrome 106 should support them, and a newer target lets the minifier
// rewrite transparent/rgba() into that form. Verified on-device with CSS.supports().
export default defineConfig({
  define: { __BUILD__: JSON.stringify(BUILD) },
  plugins: [{
    // dist/version.json lets a running page ask "is a newer build deployed?" (js/about.js)
    name: 'version-json',
    generateBundle() { this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ id: BUILD.id }) }); }
  }],
  build: {
    target: 'chrome106',
    cssTarget: 'chrome61',
    // upload.html (receipts) and cook.html (recipes from the fridge) are phone pages. Separate entries, so nothing
    // of them lands in the frame bundle.
    rollupOptions: { input: { main: 'index.html', upload: 'upload.html', cook: 'cook.html' } },
  },
  server: { host: true },
});
