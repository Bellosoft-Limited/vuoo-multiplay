import type { PresentationDisplay } from '@vuoo/experience-sdk';
import { runExperienceConformance, type ConformanceOptions } from '@vuoo/experience-sdk/testing';
import { describe } from 'vitest';

import { DISPLAY, alinhamaniaExperience } from './index.js';

const options: ConformanceOptions = {
  validConfigurations: [{}],
  invalidConfigurations: [{ locale: 'pt-BR' }, { rounds: 3 }, null],
  validCommands: [
    { type: 'alinhamania.side.choose', actor: 'participant', payload: { side: 'X' } },
    { type: 'alinhamania.move.push', actor: 'participant', payload: { edge: 'left', index: 0 } },
    { type: 'alinhamania.match.start', actor: 'host', payload: {} },
    { type: 'alinhamania.match.restart', actor: 'host', payload: {} },
    { type: 'alinhamania.lobby.return', actor: 'host', payload: {} },
    { type: 'alinhamania.mode.set', actor: 'participant', payload: { mode: 'bestOf3' } },
    { type: 'alinhamania.match.next', actor: 'host', payload: {} },
    { type: 'alinhamania.size.set', actor: 'participant', payload: { size: 5 } },
    { type: 'alinhamania.push.set', actor: 'participant', payload: { style: 'sliding' } },
    { type: 'alinhamania.limit.set', actor: 'participant', payload: { limit: 10 } },
    { type: 'alinhamania.time.set', actor: 'participant', payload: { seconds: 5 } },
    { type: 'alinhamania.game.set', actor: 'participant', payload: { game: 'ghost' } },
    { type: 'alinhamania.mark.place', actor: 'participant', payload: { cell: 4 } },
    { type: 'alinhamania.bot.add', actor: 'participant', payload: { side: 'X' } },
    { type: 'alinhamania.bot.remove', actor: 'participant', payload: { side: 'O' } },
    { type: 'alinhamania.bot.level', actor: 'participant', payload: { seat: 1, level: 'hard' } },
  ],
  invalidCommands: [
    // The client never says who it is, which team moves or the result: only the intention.
    { type: 'alinhamania.side.choose', actor: 'participant', payload: { side: 'Z' } },
    { type: 'alinhamania.side.choose', actor: 'participant', payload: { side: 'X', team: 'O' } },
    { type: 'alinhamania.move.push', actor: 'participant', payload: { edge: 'left', index: 5 } },
    {
      type: 'alinhamania.move.push',
      actor: 'participant',
      payload: { edge: 'diagonal', index: 0 },
    },
    {
      type: 'alinhamania.move.push',
      actor: 'participant',
      payload: { edge: 'left', index: 0, team: 'X' },
    },
    { type: 'alinhamania.match.start', actor: 'host', payload: { first: 'X' } },
    { type: 'alinhamania.match.restart', actor: 'host', payload: { first: 'X' } },
    { type: 'alinhamania.mode.set', actor: 'participant', payload: { mode: 'bestOf5' } },
    { type: 'alinhamania.match.next', actor: 'host', payload: { first: 'X' } },
    { type: 'alinhamania.size.set', actor: 'participant', payload: { size: 6 } },
    { type: 'alinhamania.push.set', actor: 'participant', payload: { style: 'fast' } },
    { type: 'alinhamania.limit.set', actor: 'participant', payload: { limit: 7 } },
    { type: 'alinhamania.time.set', actor: 'participant', payload: { seconds: 4 } },
    { type: 'alinhamania.game.set', actor: 'participant', payload: { game: 'chess' } },
    { type: 'alinhamania.mark.place', actor: 'participant', payload: { cell: 25 } },
    { type: 'alinhamania.bot.add', actor: 'participant', payload: { side: 'Z' } },
    { type: 'alinhamania.bot.remove', actor: 'participant', payload: {} },
    { type: 'alinhamania.bot.level', actor: 'participant', payload: { seat: 1, level: 'insane' } },
  ],
};

runExperienceConformance(alinhamaniaExperience, options);

// The alinhamania also proves the other presentation mode, so a copied game passes whichever it picks.
const otherModes = (['required', 'none'] as const).filter((mode) => mode !== DISPLAY);

function withDisplay(display: PresentationDisplay) {
  const { manifest } = alinhamaniaExperience;
  const { server, controller } = manifest.entrypoints;
  return {
    ...alinhamaniaExperience,
    manifest: {
      ...manifest,
      presentation: { display },
      entrypoints:
        display === 'none' ? { server, controller } : { server, controller, display: 'display' },
    },
  };
}

for (const display of otherModes) {
  describe(`presentation.display ${display}`, () => {
    runExperienceConformance(withDisplay(display), options);
  });
}
