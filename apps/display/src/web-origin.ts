// Origin of the web app, which is also the join URL of the QR Codes (ADR-0009): this origin in production (one origin,
// ADR-0013); in development the web app runs on its own port (`VITE_WEB_ORIGIN`, default `http://localhost:5173`).
export function webOrigin(): string {
  const configured = import.meta.env.VITE_WEB_ORIGIN as string | undefined;
  if (configured) return configured;
  return import.meta.env.DEV ? 'http://localhost:5173' : window.location.origin;
}

/** Join URL of a room, the same the host panel shows (`/?code=`). */
export const joinUrlFor = (publicCode: string): string => `${webOrigin()}/?code=${publicCode}`;
