import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Standalone app (dev server + static build). The API is proxied in development.
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { '/api': 'http://localhost:8787' } },
  build: { outDir: 'dist/app' },
});
