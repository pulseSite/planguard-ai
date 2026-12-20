import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// One self-contained ES module that registers <planguard-app>, for embedding in Wix
// (Custom Element) or any other site. CSS is inlined into the element's shadow root.
export default defineConfig({
  plugins: [react()],
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    outDir: 'dist/element',
    emptyOutDir: true,
    cssCodeSplit: false,
    lib: { entry: 'src/element.tsx', formats: ['es'], fileName: () => 'planguard-app.js' },
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
