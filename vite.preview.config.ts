import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

/**
 * Local browser preview: the real client and server code in one HTML file,
 * with Reddit's SDK swapped for in-browser stand-ins (src/preview).
 * Open dist/preview/index.html directly, or run `npm run preview`.
 */
export default defineConfig({
  root: here('./src/preview'),
  base: './',
  plugins: [react(), viteSingleFile()],
  resolve: {
    alias: [
      { find: '@devvit/web/server', replacement: here('./src/preview/devvitServer.ts') },
      { find: '@devvit/web/client', replacement: here('./src/preview/devvitClient.ts') },
    ],
  },
  build: {
    outDir: here('./dist/preview'),
    emptyOutDir: true,
    assetsInlineLimit: 100_000_000,
  },
  preview: { port: 4173 },
});
