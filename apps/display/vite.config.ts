import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * Realtime and the pairing exchange (`/api/v1/display/pair`) live on the same origin as the app: in
 * development and preview, Vite forwards `/api` and the WebSocket `/realtime` to the server; in production, the
 * reverse proxy does the same. `VUOO_API_URL` changes the target (e.g. a server on another port in E2E).
 */
const target = process.env.VUOO_API_URL ?? 'http://localhost:3000';
const realtimeProxy = {
  '/api': { target },
  '/realtime': { target, ws: true },
};

export default defineConfig(({ command }) => ({
  // In the production image the server serves this app under `/display` (static-mounts.ts).
  base: command === 'build' ? '/display/' : '/',
  plugins: [react(), tailwindcss()],
  server: { port: 5174, strictPort: true, proxy: realtimeProxy },
  preview: { port: 5174, strictPort: true, proxy: realtimeProxy },
}));
