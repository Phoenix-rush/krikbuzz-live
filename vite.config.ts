import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'PORT');
  const target = 'http://127.0.0.1:' + (process.env.PORT || env.PORT || '4000');
  return {
    root: 'web',
    plugins: [react(), tailwindcss()],
    server: {
      host: '127.0.0.1',
      port: 5173,
      strictPort: true,
      proxy: { '^/api/': target, '/ws': { target, ws: true } },
    },
    build: { outDir: '../dist/web', emptyOutDir: true },
  };
});
