import type { ExperienceCommand } from '@vuoo/experience-sdk';
import { createTestContext } from '@vuoo/experience-sdk/testing';
import { describe, expect, it } from 'vitest';

import type { GamePublicState } from '../contracts.js';
import { tictaccrazyExperience } from '../index.js';
import { catalogs } from './catalogs.js';
import { defineArena, tictacarenaExperience } from './index.js';

const ANA = { participantId: 'p-ana', nickname: 'Ana' };
const BIA = { participantId: 'p-bia', nickname: 'Bia' };

const command = (
  type: string,
  participantId: string | null,
  payload: unknown = {},
): ExperienceCommand => ({
  type,
  commandId: `c-${type}-${String(participantId)}-${JSON.stringify(payload)}`,
  actor: participantId ? { role: 'participant', participantId } : { role: 'host' },
  payload,
});

async function opened() {
  const game = defineArena({ random: () => 0 }).create();
  const { context, recorded } = createTestContext({
    configuration: {},
    participants: [ANA, BIA],
  });
  await game.initialize(context);
  await game.start();
  const pub = () => recorded.states.at(-1) as GamePublicState;
  return { game, recorded, pub };
}

describe('the Arena experience', () => {
  it('has its own key and namespace, a required big screen and the creator on it', () => {
    const { manifest } = tictacarenaExperience;
    expect(manifest.key).toBe('vuoo.tictacarena');
    expect(manifest.presentation).toEqual({ display: 'required', creator: 'display' });
    expect(manifest.entrypoints).toEqual({
      server: 'server',
      display: 'display',
      controller: 'controller',
    });
    expect(manifest.catalog.players).toEqual({ min: 2, max: 8 });
    expect(
      Object.keys(tictacarenaExperience.commands).every((type) => type.startsWith('tictacarena.')),
    ).toBe(true);
    expect(
      Object.keys(tictacarenaExperience.events).every((type) => type.startsWith('tictacarena.')),
    ).toBe(true);
  });

  it('declares exactly the commands of the game, only renamed', () => {
    const renamed = Object.keys(tictaccrazyExperience.commands).map((type) =>
      type.replace('tictaccrazy.', 'tictacarena.'),
    );
    expect(Object.keys(tictacarenaExperience.commands).sort()).toEqual(renamed.sort());
  });

  it('starts a room in the Arena game type', async () => {
    const { pub } = await opened();
    expect(pub().mode).toBe('arena');
    expect(pub().arena).not.toBeNull();
  });

  it('plays with the Arena commands and publishes the events in its namespace', async () => {
    const { game, recorded, pub } = await opened();
    await game.handleCommand(command('tictacarena.side.choose', ANA.participantId, { side: 'X' }));
    await game.handleCommand(command('tictacarena.side.choose', BIA.participantId, { side: 'O' }));
    await game.handleCommand(command('tictacarena.match.start', null));
    expect(pub().phase).toBe('playing');
    await game.handleCommand(
      command('tictacarena.move.push', ANA.participantId, { edge: 'left', index: 0 }),
    );
    expect(recorded.events.map((event) => event.type)).toEqual([
      'tictacarena.match.started',
      'tictacarena.move.made',
    ]);
  });

  it('has the texts of the game and its own in both locales', () => {
    for (const locale of ['en-GB', 'pt-BR'] as const) {
      expect(catalogs[locale]['tictaccrazy.lobby.sideX']).toBeTruthy();
      expect(catalogs[locale]['tictacarena.catalog.title']).toBeTruthy();
    }
    expect(Object.keys(catalogs['pt-BR']).sort()).toEqual(Object.keys(catalogs['en-GB']).sort());
  });
});
