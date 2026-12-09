// The Arena experience (`vuoo.tictacarena`) is the same game on a big screen. The platform keeps the commands and events
// of each experience in its own namespace, so the Arena renames them at its edges and the game inside never knows: a
// command `tictacarena.move.push` reaches the game as `tictaccrazy.move.push`, and its events go out the other way.
export const GAME_NAMESPACE = 'tictaccrazy';
export const ARENA_NAMESPACE = 'tictacarena';

function rename(type: string, from: string, to: string): string {
  return type.startsWith(`${from}.`) ? `${to}.${type.slice(from.length + 1)}` : type;
}

/** `tictacarena.move.push` → `tictaccrazy.move.push`. */
export const toGameType = (type: string): string => rename(type, ARENA_NAMESPACE, GAME_NAMESPACE);

/** `tictaccrazy.move.push` → `tictacarena.move.push`. */
export const toArenaType = (type: string): string => rename(type, GAME_NAMESPACE, ARENA_NAMESPACE);
