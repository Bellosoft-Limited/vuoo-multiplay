// Pure model of the Controller screen: which screen to show and what it says, from the snapshot.
import type { ExperienceUiSnapshot } from '@vuoo/experience-sdk/client';

import { BUTTONS, stacklesPrivateStateSchema, stacklesPublicStateSchema } from '../contracts.js';

export type ControllerScreen = 'connecting' | 'lobby' | 'queue' | 'playing' | 'complete';

export interface ControllerView {
  screen: ControllerScreen;
  /** Player number 1-8; 0 in the queue or before the server answered. */
  n: number;
  /** 1-based place in the queue (only on the queue screen). */
  queuePosition: number;
  reconnecting: boolean;
}

export function viewOf(snapshot: ExperienceUiSnapshot, participantId: string): ControllerView {
  const reconnecting = snapshot.connection === 'reconnecting';
  const own = stacklesPrivateStateSchema.safeParse(snapshot.privateState);
  const state = stacklesPublicStateSchema.safeParse(snapshot.publicState);
  if (!own.success || !state.success) {
    return { screen: 'connecting', n: 0, queuePosition: 0, reconnecting };
  }
  const n = own.data.n;
  if (n === 0) {
    const waiting = state.data.players.filter((player) => player.n === 0);
    const queuePosition = waiting.findIndex((player) => player.id === participantId) + 1;
    return { screen: 'queue', n, queuePosition: Math.max(queuePosition, 1), reconnecting };
  }
  const screen: ControllerScreen =
    state.data.phase === 'playing'
      ? 'playing'
      : state.data.phase === 'complete'
        ? 'complete'
        : 'lobby';
  return { screen, n, queuePosition: 0, reconnecting };
}

export type ButtonName = keyof typeof BUTTONS;

/** Bitmask of the buttons held by the active pointers. */
export function maskOf(held: Iterable<ButtonName>): number {
  let mask = 0;
  for (const name of held) mask |= BUTTONS[name];
  return mask;
}

/** Player colours (face, shadow) by number 1-8, from docs/art-direction.md. */
export const PLAYER_COLORS: readonly { face: string; shade: string }[] = [
  { face: '#EE3F55', shade: '#C42B40' },
  { face: '#FF7A14', shade: '#D45F00' },
  { face: '#FFCB1F', shade: '#D9A300' },
  { face: '#72B81A', shade: '#56910C' },
  { face: '#0FA595', shade: '#0A7F73' },
  { face: '#3AAEF8', shade: '#1E88D0' },
  { face: '#8253E6', shade: '#6338C2' },
  { face: '#FF94CC', shade: '#E06BA9' },
];

export function colorOf(n: number): { face: string; shade: string } {
  return PLAYER_COLORS[Math.min(Math.max(n, 1), 8) - 1] ?? { face: '#AEB3BA', shade: '#6E747C' };
}
