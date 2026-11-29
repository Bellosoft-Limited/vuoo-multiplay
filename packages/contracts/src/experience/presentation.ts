import type { ExperienceManifest, PresentationDisplay } from './manifest.js';

// How the manifest presentation decides joining and starting (SDK 1.1; ADR-0008). Pure functions over plain facts,
// so the server use cases, the public room list and the conformance suite apply exactly the same rule. An open room
// always runs its game and accepts players while a seat is free (ADR-0008): a game that needs everyone before a round
// gathers them in its own state and starts the round with a host action.

/** Seats of a room: the room limit, never above the `players.max` of its experience. */
export function seatLimit(
  manifest: Pick<ExperienceManifest, 'catalog'>,
  roomMaxParticipants: number,
): number {
  return Math.min(roomMaxParticipants, manifest.catalog.players.max);
}

export interface JoinFacts {
  /** Participants that hold a seat (docs/domain-model.md §7). */
  participantCount: number;
  /** `seatLimit` of the room. */
  seatLimit: number;
}

export type JoinRefusal = 'ROOM_FULL';

/** Why a new participant cannot join now, or `null`. */
export function joinRefusal(facts: JoinFacts): JoinRefusal | null {
  if (facts.participantCount >= facts.seatLimit) return 'ROOM_FULL';
  return null;
}

export interface StartFacts {
  display: PresentationDisplay;
  /** A Display has connected at least once in the current room session. */
  displayConnected: boolean;
}

export type StartRefusal = 'DISPLAY_NOT_CONNECTED';

/**
 * Why the host cannot start the experience by hand now, or `null`. The automatic start that follows a room opening
 * (ADR-0008) does not wait for the big screen: an open room is a running game.
 */
export function startRefusal(facts: StartFacts): StartRefusal | null {
  if (facts.display === 'required' && !facts.displayConnected) return 'DISPLAY_NOT_CONNECTED';
  return null;
}
