import type { ExperienceUiSnapshot, ExperienceUiViewer } from '@vuoo/experience-sdk/client';
import { describe, expect, it } from 'vitest';

import { BUTTONS, type FirewaterPrivateState, type FirewaterPublicState } from '../contracts.js';
import { levelTimeLimitMs } from '../rules/level.js';
import { privateStateOf } from '../rules/state.js';
import { builtInLevel, lobbyPublicState } from '../rules/test-support.js';
import { maskOf, phoneViewOf } from './controller-model.js';

const level = builtInLevel(0);
const ANA: ExperienceUiViewer = { participantId: 'p-ana', isHost: false };
const ROLES: FirewaterPublicState['roles'] = {
  fire: { participantId: 'p-ana', nickname: 'Ana', online: true },
  water: { participantId: 'p-bia', nickname: 'Bia', online: true },
};

function state(overrides: Partial<FirewaterPublicState> = {}): FirewaterPublicState {
  return {
    ...lobbyPublicState({
      level,
      levelIndex: 0,
      hearts: 3,
      timeLimitMs: levelTimeLimitMs(level),
      roles: ROLES,
    }),
    ...overrides,
  };
}

function snapshot(
  shared: FirewaterPublicState | null,
  own: FirewaterPrivateState | null = shared ? privateStateOf(shared, level, 'fire') : null,
  connection: 'connected' | 'reconnecting' = 'connected',
): ExperienceUiSnapshot<FirewaterPublicState, FirewaterPrivateState> {
  return {
    instanceStatus: 'RUNNING',
    connection,
    participants: [],
    publicState: shared,
    privateState: own,
  };
}

const view = (
  shared: FirewaterPublicState | null,
  own?: FirewaterPrivateState | null,
  viewer: ExperienceUiViewer = ANA,
) => phoneViewOf(snapshot(shared, own), viewer, { startLevel: '1', hearts: 3 });

describe('phone model', () => {
  it('waits for the state, and for the player’s own state', () => {
    expect(view(null).screen).toBe('connecting');
    expect(view(state(), null).screen).toBe('connecting');
  });

  it('points a host without a seat to the big screen', () => {
    expect(view(state(), null, { participantId: null, isHost: true }).screen).toBe('host');
  });

  it('has no role when both characters are taken by others', () => {
    const others: FirewaterPublicState['roles'] = {
      fire: { participantId: 'p-carl', nickname: 'Carl', online: true },
      water: { participantId: 'p-bia', nickname: 'Bia', online: true },
    };
    expect(view(state({ roles: others }), null).screen).toBe('noRole');
    const own = privateStateOf(state({ roles: others }), level, null);
    expect(view(state({ roles: others }), own)).toMatchObject({ screen: 'noRole', role: null });
  });

  it('follows the public phase for a seated player', () => {
    for (const phase of [
      'lobby',
      'countdown',
      'playing',
      'paused',
      'cleared',
      'failed',
      'finished',
    ] as const) {
      expect(view(state({ phase })).screen).toBe(phase);
    }
  });

  it('keeps the controls live in countdown, playing and paused while connected', () => {
    expect(view(state({ phase: 'lobby' })).controlsLive).toBe(false);
    expect(view(state({ phase: 'countdown' })).controlsLive).toBe(true);
    expect(view(state({ phase: 'playing' })).controlsLive).toBe(true);
    expect(view(state({ phase: 'paused' })).controlsLive).toBe(true);
    expect(view(state({ phase: 'cleared' })).controlsLive).toBe(false);
    const shared = state({ phase: 'playing' });
    const reconnecting = phoneViewOf(snapshot(shared, undefined, 'reconnecting'), ANA, undefined);
    expect(reconnecting).toMatchObject({ controlsLive: false, reconnecting: true });
  });

  it('keeps the controls off while the experience is not running: every send would be refused', () => {
    const shared = state({ phase: 'playing' });
    for (const instanceStatus of ['NOT_STARTED', 'STOPPED'] as const) {
      const stopped = phoneViewOf({ ...snapshot(shared), instanceStatus }, ANA, undefined);
      expect(stopped, instanceStatus).toMatchObject({ screen: 'playing', controlsLive: false });
    }
  });

  it('carries the attempt, so the phone notices a restart', () => {
    expect(view(state()).attempt).toBe(0);
    expect(view(state({ phase: 'countdown', attempt: 2 })).attempt).toBe(2);
  });

  it('counts the countdown down in whole seconds from the ticks left', () => {
    expect(view(state({ phase: 'countdown', tick: 0, countdownEndTick: 180 })).countdown).toBe(3);
    expect(view(state({ phase: 'countdown', tick: 61, countdownEndTick: 180 })).countdown).toBe(2);
    expect(view(state({ phase: 'countdown', tick: 179, countdownEndTick: 180 })).countdown).toBe(1);
    expect(view(state({ phase: 'countdown', tick: 180, countdownEndTick: 180 })).countdown).toBe(0);
    expect(view(state({ phase: 'playing' })).countdown).toBeNull();
  });

  it('reads the player’s own data from the private state', () => {
    const shared = state({ phase: 'playing' });
    const own: FirewaterPrivateState = {
      role: 'fire',
      phase: 'playing',
      hearts: 2,
      gems: { collected: 1, total: 4 },
      alive: false,
      respawnMs: 1200,
      outcome: null,
    };
    expect(view(shared, own)).toMatchObject({
      role: 'fire',
      hearts: 2,
      maxHearts: 3,
      gems: { collected: 1, total: 4 },
      dead: true,
      respawnMs: 1200,
    });
  });

  it('tells whether the lobby waits for the partner or for the host', () => {
    expect(view(state()).bothReady).toBe(true);
    const offline = { ...ROLES, water: { participantId: 'p-bia', nickname: 'Bia', online: false } };
    expect(view(state({ roles: offline })).bothReady).toBe(false);
    expect(view(state({ roles: { ...ROLES, water: null } })).bothReady).toBe(false);
  });

  it('names the player the paused game waits for', () => {
    expect(view(state({ phase: 'paused', waitingFor: 'p-bia' })).waitingFor).toBe('Bia');
    expect(view(state({ phase: 'paused', waitingFor: 'p-gone' })).waitingFor).toBeNull();
  });

  it('tells when the host paused the game', () => {
    expect(view(state({ phase: 'paused', pausedByHost: true })).pausedByHost).toBe(true);
    expect(view(state({ phase: 'paused', waitingFor: 'p-bia' })).pausedByHost).toBe(false);
  });

  it('builds the button mask of the held pointers', () => {
    expect(maskOf([])).toBe(0);
    expect(maskOf(['left', null, 'jump'])).toBe(BUTTONS.left | BUTTONS.jump);
    expect(maskOf(['right', 'right', 'action'])).toBe(BUTTONS.right | BUTTONS.action);
  });
});
