import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: { port: 5178, host: '127.0.0.1' },
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 2000,
    // girl.html is a second, standalone viewer. Without this it is left out of
    // dist/ entirely and its module entry never gets rewritten/emitted.
    rollupOptions: { input: { main: 'index.html', girl: 'girl.html' } },
  },
});
