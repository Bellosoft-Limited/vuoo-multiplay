/**
/**
 * Generates the `messageId` (UUID v4) of client commands.
 *
 * `crypto.randomUUID()` only exists in a secure context (HTTPS or localhost). A phone opening the
 * Controller by a local network IP (`http://192.168.x.x`) does not have the function, and the connection broke
 * on the first command. `crypto.getRandomValues()` also exists outside a secure context.
 */
/** The minimum of `crypto` the generator uses; own type because the package also compiles without the DOM lib. */
export interface RandomSource {
  getRandomValues<T extends Uint8Array<ArrayBuffer>>(array: T): T;
}

export function createMessageId(random: RandomSource = crypto): string {
  const bytes = random.getRandomValues(new Uint8Array(16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40; // version 4
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80; // variante RFC 4122
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
