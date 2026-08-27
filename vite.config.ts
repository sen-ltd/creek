import { defineConfig } from 'vite';

export default defineConfig({
  base: '/portfolio/creek/',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
