/**
 * WebSocket address of the server (`/realtime`). Without `VITE_REALTIME_URL`, it uses the same origin as the
 * page: Vite (in development and preview) and the reverse proxy (in production) forward the
 * path to the server. It never carries a credential (invariant 6).
 */
export function realtimeUrl(
  location: { protocol: string; host: string },
  override?: string,
): string {
  if (override) return override;
  const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${scheme}//${location.host}/realtime`;
}
