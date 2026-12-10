// Pure model of the phone (GDD §7): which screen to show and what it says, from the snapshot. The private state is
// the source of truth for the player's own data (role, hearts, gems, alive); the public state gives the rest (phase,
// countdown, roles, outcome, clears). It decides nothing: the server already did.
import type { ExperienceUiSnapshot, ExperienceUiViewer } from '@vuoo/experience-sdk/client';

import {
  BUTTONS,
  DEFAULT_HEARTS,
  ELEMENTS,
  firewaterConfigurationSchema,
  INPUT_PHASES,
  TICKS_PER_SECOND,
  type ButtonName,
  type ClearWire,
  type Element,
  type FirewaterPrivateState,
  type FirewaterPublicState,
  type OutcomeWire,
  type Phase,
} from '../contracts.js';

export type PhoneScreen =
  /** No state yet, or the player's own state has not arrived. */
  | 'connecting'
  /** A host without a seat: the game is on the big screen. */
  | 'host'
  /** A participant without a role (both characters taken). */
  | 'noRole'
  | Phase;

export interface RoleSlot {
  readonly element: Element;
  readonly nickname: string | null;
  readonly online: boolean;
}

export interface PhoneView {
  readonly screen: PhoneScreen;
  readonly role: Element | null;
  /**
   * The four controls send input: in `INPUT_PHASES` (the server stores input while paused), while connected and while
   * the experience runs (otherwise the server refuses every send as `EXPERIENCE_NOT_READY`).
   */
  readonly controlsLive: boolean;
  readonly reconnecting: boolean;
  readonly levelIndex: number;
  /** Attempt at the level (public `attempt`): a new one means the server released every button. */
  readonly attempt: number;
  readonly hearts: number;
  /** Hearts at the start of a level (configuration), for the empty slots. */
  readonly maxHearts: number;
  readonly gems: { readonly collected: number; readonly total: number };
  readonly doorOpen: boolean;
  /** Dead and waiting to respawn while playing. */
  readonly dead: boolean;
  readonly respawnMs: number;
  /** Whole seconds left in a countdown (3, 2, 1), 0 at "go"; `null` outside the countdown. */
  readonly countdown: number | null;
  /** Lobby: both seats are taken and online, so only the host is missing. */
  readonly bothReady: boolean;
  readonly slots: readonly RoleSlot[];
  /** Paused: the nickname of the player the game waits for. */
  readonly waitingFor: string | null;
  /** Paused: the host paused the level, so it waits for the host's Resume. */
  readonly pausedByHost: boolean;
  readonly outcome: OutcomeWire | null;
  /** Hearts each character has left (cleared summary). */
  readonly heartsLeft: Readonly<Record<Element, number>>;
  readonly clears: readonly ClearWire[];
}

type Snapshot = ExperienceUiSnapshot<FirewaterPublicState, FirewaterPrivateState>;

function maxHeartsOf(configuration: unknown): number {
  const parsed = firewaterConfigurationSchema.safeParse(configuration ?? {});
  return parsed.success ? parsed.data.hearts : DEFAULT_HEARTS;
}

function screenOf(
  shared: FirewaterPublicState | null,
  own: FirewaterPrivateState | null,
  viewer: ExperienceUiViewer,
): PhoneScreen {
  if (viewer.participantId === null) return viewer.isHost ? 'host' : 'connecting';
  if (shared === null) return 'connecting';
  if (own === null) {
    const takenByOthers = ELEMENTS.every((element) => {
      const role = shared.roles[element];
      return role !== null && role.participantId !== viewer.participantId;
    });
    return takenByOthers ? 'noRole' : 'connecting';
  }
  if (own.role === null) return 'noRole';
  return shared.phase;
}

export function phoneViewOf(
  snapshot: Snapshot,
  viewer: ExperienceUiViewer,
  configuration: unknown,
): PhoneView {
  const shared = snapshot.publicState;
  const own = snapshot.privateState;
  const screen = screenOf(shared, own, viewer);
  const role = screen === 'connecting' || screen === 'host' ? null : (own?.role ?? null);
  const reconnecting = snapshot.connection === 'reconnecting';
  const hearts = own?.hearts ?? 0;
  const ticksLeft =
    shared?.phase === 'countdown' && shared.countdownEndTick !== null
      ? shared.countdownEndTick - shared.tick
      : null;
  const waiting = shared
    ? ELEMENTS.map((element) => shared.roles[element]).find(
        (seat) => seat !== null && seat.participantId === shared.waitingFor,
      )
    : undefined;
  return {
    screen,
    role,
    controlsLive:
      role !== null &&
      !reconnecting &&
      snapshot.instanceStatus === 'RUNNING' &&
      INPUT_PHASES.has(screen),
    reconnecting,
    levelIndex: shared?.levelIndex ?? 0,
    attempt: shared?.attempt ?? 0,
    hearts,
    maxHearts: Math.max(maxHeartsOf(configuration), hearts),
    gems: own?.gems ?? { collected: 0, total: 0 },
    doorOpen: role !== null && shared !== null && shared.doorsOpen[role],
    dead: screen === 'playing' && own?.alive === false,
    respawnMs: own?.respawnMs ?? 0,
    countdown: ticksLeft === null ? null : Math.max(0, Math.ceil(ticksLeft / TICKS_PER_SECOND)),
    bothReady: shared !== null && ELEMENTS.every((element) => shared.roles[element]?.online),
    slots: ELEMENTS.map((element) => {
      const seat = shared?.roles[element] ?? null;
      return { element, nickname: seat?.nickname ?? null, online: seat?.online ?? false };
    }),
    waitingFor: screen === 'paused' ? (waiting?.nickname ?? null) : null,
    pausedByHost: screen === 'paused' && shared?.pausedByHost === true,
    outcome: shared?.outcome ?? null,
    heartsLeft: {
      fire: shared?.characters.fire.hearts ?? 0,
      water: shared?.characters.water.hearts ?? 0,
    },
    clears: shared?.clears ?? [],
  };
}

/** Bitmask of the buttons held by the active pointers. */
export function maskOf(held: Iterable<ButtonName | null>): number {
  let mask = 0;
  for (const name of held) if (name !== null) mask |= BUTTONS[name];
  return mask;
}
