import { ExperienceError, type ExperienceCommand } from '@vuoo/experience-sdk';
import { createTestContext } from '@vuoo/experience-sdk/testing';
import { describe, expect, it } from 'vitest';

import type { BandejaPrivateState, BandejaPublicState } from '../contracts.js';
import { MAX_TAPS_PER_SECOND } from '../rules/taps.js';
import { createBandeja } from './bandeja.js';

const ANA = { participantId: 'p-ana', nickname: 'Ana' };
const BIA = { participantId: 'p-bia', nickname: 'Bia' };

let commandCount = 0;
const tapBy = (participantId: string): ExperienceCommand => ({
  type: 'bandeja.tap',
  commandId: `c-${String((commandCount += 1))}`,
  actor: { role: 'participant', participantId },
  payload: {},
});
const reset: () => ExperienceCommand = () => ({
  type: 'bandeja.round.reset',
  commandId: `c-${String((commandCount += 1))}`,
  actor: { role: 'host' },
  payload: {},
});

async function started(clock = { ms: 0 }) {
  const game = createBandeja({ now: () => clock.ms });
  const { context, recorded } = createTestContext({
    configuration: {
      panelPreset: 'classic' as const,
      durationSec: 90,
      speed: 1,
      openSides: false,
    },
    participants: [ANA],
  });
  await game.initialize(context);
  await game.start();
  const lastPublic = () => recorded.states.at(-1) as BandejaPublicState;
  const lastPrivate = (id: string) =>
    recorded.participantStates.get(id)?.at(-1) as BandejaPrivateState | undefined;
  return { game, recorded, clock, lastPublic, lastPrivate };
}

describe('bandeja server', () => {
  it('counts a tap and publishes the ranking and the private score', async () => {
    const { game, lastPublic, lastPrivate } = await started();
    await game.handleCommand(tapBy(ANA.participantId));
    expect(lastPublic()).toMatchObject({
      total: 1,
      players: 1,
      ranking: [{ nickname: 'Ana', taps: 1 }],
    });
    expect(lastPrivate(ANA.participantId)).toEqual({ roundNumber: 1, taps: 1 });
  });

  it('refuses taps beyond the limit per second', async () => {
    const { game, clock } = await started();
    for (let i = 0; i < MAX_TAPS_PER_SECOND; i += 1)
      await game.handleCommand(tapBy(ANA.participantId));
    await expect(game.handleCommand(tapBy(ANA.participantId))).rejects.toThrow(ExperienceError);
    clock.ms = 1000;
    await expect(game.handleCommand(tapBy(ANA.participantId))).resolves.toBeUndefined();
  });

  it('lets a newcomer play at once and keeps the score across a reconnection', async () => {
    const { game, lastPrivate } = await started();
    await game.participantJoined?.(BIA);
    await game.handleCommand(tapBy(BIA.participantId));
    await game.participantDisconnected?.(BIA.participantId);
    await game.participantReconnected?.(BIA);
    expect(lastPrivate(BIA.participantId)).toEqual({ roundNumber: 1, taps: 1 });
  });

  it('starts a new round from the host action: scores at zero, offline players dropped', async () => {
    const { game, recorded, lastPublic } = await started();
    await game.participantJoined?.(BIA);
    await game.handleCommand(tapBy(ANA.participantId));
    await game.participantDisconnected?.(BIA.participantId);
    await game.handleCommand(reset());
    expect(recorded.events.at(-1)).toEqual({
      type: 'bandeja.round.reset',
      payload: { roundNumber: 2 },
    });
    expect(lastPublic()).toEqual({
      roundNumber: 2,
      total: 0,
      players: 1,
      ranking: [{ nickname: 'Ana', taps: 0, online: true }],
    });
  });

  it('refuses commands after stop', async () => {
    const { game } = await started();
    await game.stop();
    await expect(game.handleCommand(tapBy(ANA.participantId))).rejects.toMatchObject({
      code: 'EXPERIENCE_NOT_READY',
    });
  });
});
