import { defineConfig } from 'vite';

// base './' so the build works on GitHub Pages under /<repo>/ and inside Capacitor.
export default defineConfig({
  base: './',
  build: { target: 'es2020' },
});
