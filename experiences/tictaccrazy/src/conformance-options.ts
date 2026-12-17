// Command samples of the conformance test of the game (and of the Arena, which renames them). No test utilities
// here: the tests give it the conformance type.
export const options = {
  validConfigurations: [{}, { control: 'admin', game: 'ghost', size: '5', turnTime: '5' }] as [
    unknown,
    unknown,
  ],
  invalidConfigurations: [{ locale: 'pt-BR' }, { rounds: 3 }, null],
  validCommands: [
    { type: 'tictaccrazy.side.choose', actor: 'participant' as const, payload: { side: 'X' } },
    {
      type: 'tictaccrazy.move.push',
      actor: 'participant' as const,
      payload: { edge: 'left', index: 0 },
    },
    { type: 'tictaccrazy.match.start', actor: 'host' as const, payload: {} },
    { type: 'tictaccrazy.match.restart', actor: 'host' as const, payload: {} },
    { type: 'tictaccrazy.lobby.return', actor: 'host' as const, payload: {} },
    { type: 'tictaccrazy.mode.set', actor: 'participant' as const, payload: { mode: 'bestOf3' } },
    { type: 'tictaccrazy.match.next', actor: 'host' as const, payload: {} },
    { type: 'tictaccrazy.size.set', actor: 'participant' as const, payload: { size: 5 } },
    { type: 'tictaccrazy.push.set', actor: 'participant' as const, payload: { style: 'sliding' } },
    { type: 'tictaccrazy.limit.set', actor: 'participant' as const, payload: { limit: 10 } },
    { type: 'tictaccrazy.time.set', actor: 'participant' as const, payload: { seconds: 5 } },
    { type: 'tictaccrazy.game.set', actor: 'participant' as const, payload: { game: 'ghost' } },
    { type: 'tictaccrazy.mark.place', actor: 'participant' as const, payload: { cell: 4 } },
    { type: 'tictaccrazy.bot.add', actor: 'participant' as const, payload: { side: 'X' } },
    { type: 'tictaccrazy.bot.remove', actor: 'participant' as const, payload: { side: 'O' } },
    {
      type: 'tictaccrazy.bot.level',
      actor: 'participant' as const,
      payload: { seat: 1, level: 'hard' },
    },
    {
      type: 'tictaccrazy.reaction.send',
      actor: 'participant' as const,
      payload: { reaction: 'fire' },
    },
    {
      type: 'tictaccrazy.hint.set',
      actor: 'participant' as const,
      payload: { edge: 'left', index: 1 },
    },
    { type: 'tictaccrazy.hint.set', actor: 'participant' as const, payload: { cell: 4 } },
    {
      type: 'tictaccrazy.power.use',
      actor: 'participant' as const,
      payload: { power: 'remove', cell: 3 },
    },
    {
      type: 'tictaccrazy.power.use',
      actor: 'participant' as const,
      payload: { power: 'swap', cells: [0, 5] },
    },
    {
      type: 'tictaccrazy.power.use',
      actor: 'participant' as const,
      payload: {
        power: 'double',
        entries: [
          { edge: 'left', index: 0 },
          { edge: 'top', index: 1 },
        ],
      },
    },
    { type: 'tictaccrazy.game.set', actor: 'participant' as const, payload: { game: 'powers' } },
  ],
  invalidCommands: [
    // The client never says who it is, which team moves or the result: only the intention.
    { type: 'tictaccrazy.side.choose', actor: 'participant' as const, payload: { side: 'Z' } },
    {
      type: 'tictaccrazy.side.choose',
      actor: 'participant' as const,
      payload: { side: 'X', team: 'O' },
    },
    {
      type: 'tictaccrazy.move.push',
      actor: 'participant' as const,
      payload: { edge: 'left', index: 5 },
    },
    {
      type: 'tictaccrazy.move.push',
      actor: 'participant' as const,
      payload: { edge: 'diagonal', index: 0 },
    },
    {
      type: 'tictaccrazy.move.push',
      actor: 'participant' as const,
      payload: { edge: 'left', index: 0, team: 'X' },
    },
    { type: 'tictaccrazy.match.start', actor: 'host' as const, payload: { first: 'X' } },
    { type: 'tictaccrazy.match.restart', actor: 'host' as const, payload: { first: 'X' } },
    { type: 'tictaccrazy.mode.set', actor: 'participant' as const, payload: { mode: 'bestOf5' } },
    { type: 'tictaccrazy.match.next', actor: 'host' as const, payload: { first: 'X' } },
    { type: 'tictaccrazy.size.set', actor: 'participant' as const, payload: { size: 6 } },
    { type: 'tictaccrazy.push.set', actor: 'participant' as const, payload: { style: 'fast' } },
    { type: 'tictaccrazy.limit.set', actor: 'participant' as const, payload: { limit: 7 } },
    { type: 'tictaccrazy.time.set', actor: 'participant' as const, payload: { seconds: 4 } },
    { type: 'tictaccrazy.game.set', actor: 'participant' as const, payload: { game: 'chess' } },
    { type: 'tictaccrazy.mark.place', actor: 'participant' as const, payload: { cell: 25 } },
    { type: 'tictaccrazy.bot.add', actor: 'participant' as const, payload: { side: 'Z' } },
    { type: 'tictaccrazy.bot.remove', actor: 'participant' as const, payload: {} },
    {
      type: 'tictaccrazy.bot.level',
      actor: 'participant' as const,
      payload: { seat: 1, level: 'insane' },
    },
    {
      type: 'tictaccrazy.reaction.send',
      actor: 'participant' as const,
      payload: { reaction: 'hello' },
    },
    {
      type: 'tictaccrazy.reaction.send',
      actor: 'participant' as const,
      payload: { text: 'free text' },
    },
    { type: 'tictaccrazy.hint.set', actor: 'participant' as const, payload: { cell: 4, index: 1 } },
    {
      type: 'tictaccrazy.hint.set',
      actor: 'participant' as const,
      payload: { edge: 'left', index: 9 },
    },
    { type: 'tictaccrazy.power.use', actor: 'participant' as const, payload: { power: 'fly' } },
    {
      type: 'tictaccrazy.power.use',
      actor: 'participant' as const,
      payload: { power: 'remove', cells: [1, 2] },
    },
    {
      type: 'tictaccrazy.power.use',
      actor: 'participant' as const,
      payload: { power: 'swap', cells: [1] },
    },
    {
      type: 'tictaccrazy.power.use',
      actor: 'participant' as const,
      payload: { power: 'double', entries: [] },
    },
  ],
};
