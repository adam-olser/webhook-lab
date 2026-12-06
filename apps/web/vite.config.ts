import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { docsPlugin } from './src/docs-build/plugin';

// The dev server proxies the API so the browser needs no CORS and no API URL setting.
export default defineConfig({
  plugins: [
    react(),
    docsPlugin(
      fileURLToPath(new URL('./docs', import.meta.url)),
      fileURLToPath(new URL('../api/openapi.json', import.meta.url)),
    ),
  ],
  // Every asset stays a file of its own. Inlining a small font as a data: url would be blocked by the
  // content security policy (font-src 'self'), so there is no inline limit.
  build: { assetsInlineLimit: 0 },
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:3000', '/hooks': 'http://localhost:3000' },
  },
});
