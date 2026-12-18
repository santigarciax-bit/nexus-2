import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';

const __dirname = new URL('.', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

export default defineConfig({
  base: './',
  plugins: [react()],
  publicDir: 'public-web',
  define: {
    __NEXUS_WEB__: JSON.stringify(true),
    __ATOM_URL__: JSON.stringify(process.env.ATOM_URL ?? ''),
    __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? '0.0.0'),
  },
  resolve: {
    alias: {
      '@tauri-apps/api/core': resolve(__dirname, 'src/web/tauriCore.ts'),
      '@tauri-apps/api/app': resolve(__dirname, 'src/web/tauriApp.ts'),
    },
  },
  build: {
    outDir: 'docs/app',
    emptyOutDir: true,
    target: 'es2022',
  },
  envPrefix: 'VITE_WEB_',
  server: { port: 1421 },
});
