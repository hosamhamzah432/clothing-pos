import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

export default defineConfig({
  root: 'src/renderer',
  base: './',
  plugins: [react()],
  build: {
    outDir: '../../dist/renderer',
    emptyOutDir: true,
    target: 'chrome128',
    rollupOptions: {
      // The till (Electron window) and the phone page (served by the till to paired phones).
      input: {
        main: resolve(__dirname, 'src/renderer/index.html'),
        phone: resolve(__dirname, 'src/renderer/phone.html'),
      },
    },
  },
});
