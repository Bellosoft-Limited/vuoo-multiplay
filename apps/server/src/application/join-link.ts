/**
 * Public join URL of the room (ADR-0004): Controller app + public code.
 * The code identifies the room but authorizes nothing; entry is validated by the server.
 */
export function buildJoinUrl(controllerBaseUrl: string, publicCode: string): string {
  const url = new URL(controllerBaseUrl);
  url.searchParams.set('code', publicCode);
  return url.toString();
}
