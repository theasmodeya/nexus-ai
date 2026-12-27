import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: './',
  root: '.',
  build: {
    outDir: 'dist/renderer',
    emptyOutDir: true,
    // Monaco language/worker bundles are intentionally large; keep the build
    // warning focused on application chunks rather than vendor workers.
    chunkSizeWarningLimit: 7000,
  },
  server: {
    port: 5173,
    strictPort: true,
  },
});
