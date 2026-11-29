import type { ServerMessage } from '@vuoo/contracts';

/**
 * Room ordering rule on the client (docs/realtime-protocol.md §11, ADR-0002). Each room message carries a
 * `sequence`; `room.snapshot` sets the base and what comes after must have a higher sequence. A
 * message with a repeated or lower sequence indicates possibly stale state: it is discarded and the
 * client requests a new snapshot, once until the snapshot arrives.
 */
export interface SequenceGuard {
  /** New connection: the sequence base becomes that of the next `room.snapshot`. */
  reset(): void;
  /** `true` if the message must be applied; `false` if it was discarded for being out of order. */
  accept(message: ServerMessage): boolean;
}

/**
 * @param requestSnapshot sends `room.snapshot.request`; returns `false` if there was no connection, so
 *   it is retried on the next out-of-order message.
 */
export function createSequenceGuard(requestSnapshot: () => boolean): SequenceGuard {
  /** Last sequence applied on this connection; -1 before the snapshot. */
  let last = -1;
  let requested = false;
  return {
    reset() {
      last = -1;
      requested = false;
    },
    accept(message) {
      if (!('sequence' in message)) return true;
      if (message.type === 'room.snapshot') {
        last = message.sequence;
        requested = false;
        return true;
      }
      if (message.sequence <= last) {
        if (!requested) requested = requestSnapshot();
        return false;
      }
      last = message.sequence;
      return true;
    },
  };
}
