import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export default defineConfig({
  // Served at /screener/ (on amirrezakalantari.dev and on its own workers.dev address).
  base: '/screener/',
  plugins: [svelte()],
  build: { target: 'es2022', outDir: 'dist/screener', emptyOutDir: true },
  worker: { format: 'es' },
  test: { include: ['tests/**/*.test.ts'] },
});
