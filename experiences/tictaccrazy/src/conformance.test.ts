import type { PresentationDisplay } from '@vuoo/experience-sdk';
import { runExperienceConformance, type ConformanceOptions } from '@vuoo/experience-sdk/testing';
import { describe } from 'vitest';

import { DISPLAY, tictaccrazyExperience } from './index.js';

const options: ConformanceOptions = {
  validConfigurations: [{}],
  invalidConfigurations: [{ locale: 'pt-BR' }, { rounds: 3 }, null],
  validCommands: [
    { type: 'tictaccrazy.side.choose', actor: 'participant', payload: { side: 'X' } },
    { type: 'tictaccrazy.move.push', actor: 'participant', payload: { edge: 'left', index: 0 } },
    { type: 'tictaccrazy.match.start', actor: 'host', payload: {} },
    { type: 'tictaccrazy.match.restart', actor: 'host', payload: {} },
    { type: 'tictaccrazy.lobby.return', actor: 'host', payload: {} },
    { type: 'tictaccrazy.mode.set', actor: 'participant', payload: { mode: 'bestOf3' } },
    { type: 'tictaccrazy.match.next', actor: 'host', payload: {} },
    { type: 'tictaccrazy.size.set', actor: 'participant', payload: { size: 5 } },
    { type: 'tictaccrazy.push.set', actor: 'participant', payload: { style: 'sliding' } },
    { type: 'tictaccrazy.limit.set', actor: 'participant', payload: { limit: 10 } },
    { type: 'tictaccrazy.time.set', actor: 'participant', payload: { seconds: 5 } },
    { type: 'tictaccrazy.game.set', actor: 'participant', payload: { game: 'ghost' } },
    { type: 'tictaccrazy.mark.place', actor: 'participant', payload: { cell: 4 } },
    { type: 'tictaccrazy.bot.add', actor: 'participant', payload: { side: 'X' } },
    { type: 'tictaccrazy.bot.remove', actor: 'participant', payload: { side: 'O' } },
    { type: 'tictaccrazy.bot.level', actor: 'participant', payload: { seat: 1, level: 'hard' } },
    { type: 'tictaccrazy.reaction.send', actor: 'participant', payload: { reaction: 'fire' } },
    { type: 'tictaccrazy.hint.set', actor: 'participant', payload: { edge: 'left', index: 1 } },
    { type: 'tictaccrazy.hint.set', actor: 'participant', payload: { cell: 4 } },
    { type: 'tictaccrazy.power.use', actor: 'participant', payload: { power: 'remove', cell: 3 } },
    {
      type: 'tictaccrazy.power.use',
      actor: 'participant',
      payload: { power: 'swap', cells: [0, 5] },
    },
    {
      type: 'tictaccrazy.power.use',
      actor: 'participant',
      payload: {
        power: 'double',
        entries: [
          { edge: 'left', index: 0 },
          { edge: 'top', index: 1 },
        ],
      },
    },
    { type: 'tictaccrazy.game.set', actor: 'participant', payload: { game: 'powers' } },
  ],
  invalidCommands: [
    // The client never says who it is, which team moves or the result: only the intention.
    { type: 'tictaccrazy.side.choose', actor: 'participant', payload: { side: 'Z' } },
    { type: 'tictaccrazy.side.choose', actor: 'participant', payload: { side: 'X', team: 'O' } },
    { type: 'tictaccrazy.move.push', actor: 'participant', payload: { edge: 'left', index: 5 } },
    {
      type: 'tictaccrazy.move.push',
      actor: 'participant',
      payload: { edge: 'diagonal', index: 0 },
    },
    {
      type: 'tictaccrazy.move.push',
      actor: 'participant',
      payload: { edge: 'left', index: 0, team: 'X' },
    },
    { type: 'tictaccrazy.match.start', actor: 'host', payload: { first: 'X' } },
    { type: 'tictaccrazy.match.restart', actor: 'host', payload: { first: 'X' } },
    { type: 'tictaccrazy.mode.set', actor: 'participant', payload: { mode: 'bestOf5' } },
    { type: 'tictaccrazy.match.next', actor: 'host', payload: { first: 'X' } },
    { type: 'tictaccrazy.size.set', actor: 'participant', payload: { size: 6 } },
    { type: 'tictaccrazy.push.set', actor: 'participant', payload: { style: 'fast' } },
    { type: 'tictaccrazy.limit.set', actor: 'participant', payload: { limit: 7 } },
    { type: 'tictaccrazy.time.set', actor: 'participant', payload: { seconds: 4 } },
    { type: 'tictaccrazy.game.set', actor: 'participant', payload: { game: 'chess' } },
    { type: 'tictaccrazy.mark.place', actor: 'participant', payload: { cell: 25 } },
    { type: 'tictaccrazy.bot.add', actor: 'participant', payload: { side: 'Z' } },
    { type: 'tictaccrazy.bot.remove', actor: 'participant', payload: {} },
    { type: 'tictaccrazy.bot.level', actor: 'participant', payload: { seat: 1, level: 'insane' } },
    { type: 'tictaccrazy.reaction.send', actor: 'participant', payload: { reaction: 'hello' } },
    { type: 'tictaccrazy.reaction.send', actor: 'participant', payload: { text: 'free text' } },
    { type: 'tictaccrazy.hint.set', actor: 'participant', payload: { cell: 4, index: 1 } },
    { type: 'tictaccrazy.hint.set', actor: 'participant', payload: { edge: 'left', index: 9 } },
    { type: 'tictaccrazy.power.use', actor: 'participant', payload: { power: 'fly' } },
    {
      type: 'tictaccrazy.power.use',
      actor: 'participant',
      payload: { power: 'remove', cells: [1, 2] },
    },
    { type: 'tictaccrazy.power.use', actor: 'participant', payload: { power: 'swap', cells: [1] } },
    {
      type: 'tictaccrazy.power.use',
      actor: 'participant',
      payload: { power: 'double', entries: [] },
    },
  ],
};

runExperienceConformance(tictaccrazyExperience, options);

// The tictaccrazy also proves the other presentation mode, so a copied game passes whichever it picks.
const otherModes = (['required', 'none'] as const).filter((mode) => mode !== DISPLAY);

function withDisplay(display: PresentationDisplay) {
  const { manifest } = tictaccrazyExperience;
  const { server, controller } = manifest.entrypoints;
  return {
    ...tictaccrazyExperience,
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
