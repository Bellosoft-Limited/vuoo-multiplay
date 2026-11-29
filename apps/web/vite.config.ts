import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * The API and realtime live on the same origin as the app (HttpOnly session cookie and SameSite=Lax, ADR-0005):
 * in development and preview, Vite forwards `/api` and the WebSocket `/realtime` to the server; in
 * production, the server serves this app at `/` (static-mounts.ts; ADR-0009). `VUOO_API_URL` changes the target
 * (e.g. a server on another port in E2E).
 */
const target = process.env.VUOO_API_URL ?? 'http://localhost:3000';
const apiProxy = {
  '/api': { target },
  '/realtime': { target, ws: true },
};

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5173, strictPort: true, proxy: apiProxy },
  preview: { port: 5173, strictPort: true, proxy: apiProxy },
});
