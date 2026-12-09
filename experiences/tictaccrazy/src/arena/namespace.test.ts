import { describe, expect, it } from 'vitest';

import { toArenaType, toGameType } from './namespace.js';

describe('arena namespace', () => {
  it('renames a command or event of the game to the Arena namespace and back', () => {
    expect(toArenaType('tictaccrazy.move.push')).toBe('tictacarena.move.push');
    expect(toGameType('tictacarena.move.push')).toBe('tictaccrazy.move.push');
    expect(toGameType(toArenaType('tictaccrazy.match.started'))).toBe('tictaccrazy.match.started');
  });

  it('leaves a type from another namespace alone', () => {
    expect(toArenaType('typeshot.keys.typed')).toBe('typeshot.keys.typed');
    expect(toGameType('tictaccrazyx.move.push')).toBe('tictaccrazyx.move.push');
  });
});
