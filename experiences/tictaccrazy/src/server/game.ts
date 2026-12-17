// Tic-Tac-Crazy server module: all authority lives here. The player sends only intentions (pick a side, push through
// an edge); the server validates the turn, applies the rules and publishes the result. State lives only in instance
// memory and is published only through the SDK context.
import {
  ExperienceError,
  type Experience,
  type ExperienceCommand,
  type ExperienceContext,
  type ParticipantInfo,
} from '@vuoo/experience-sdk';

import {
  GAME_COMMANDS,
  GAME_EVENTS,
  HINT_SHOWN_MS,
  REACTION_COOLDOWN_MS,
  initialSettings,
  type Control,
  type GameConfiguration,
  type GamePrivateState,
  type GamePublicState,
  type Hint,
  type MoveMadePayload,
  type Reaction,
} from '../contracts.js';
import {
  DEFAULT_BOT_LEVEL,
  chooseBotMove,
  pickBotName,
  type BotLevel,
  type BotMove,
} from '../rules/bot.js';
import { vanishingCell, type GameKind } from '../rules/ghost.js';
import {
  joinQueue,
  leaveArena,
  ranking,
  recordResult,
  rotate,
  startArena,
  type Arena,
} from '../rules/arena.js';
import { drawPowers, type PowerUse } from '../rules/powers.js';
import { emptyBoard, type PushStyle, type Team } from '../rules/board.js';
import {
  champion,
  nextMatch,
  NEXT_MATCH_MS,
  recordDraw,
  recordWin,
  seriesOver,
  startSeries,
  type Series,
  type SeriesMode,
} from '../rules/series.js';
import {
  applyMove,
  applyPlace,
  applyPower,
  isPushGame,
  blockedEntries,
  clampMoveLimit,
  BOARD_SIZE,
  type BoardSize,
  isFastTurnSeconds,
  isValidMoveLimit,
  RESULT_MS,
  skipTurn,
  startMatch,
  startRefusal,
  TURN_MS,
  type Match,
  type Seat,
} from '../rules/match.js';

/** Most players of a side (GDD 2.1: one against one or two against two). */
const MAX_PER_SIDE = 2;

interface Player {
  nickname: string;
  online: boolean;
  /** The side picked in the lobby. */
  side: Team | null;
  /** Played by the server: never sends commands, never gets a private state. */
  bot: boolean;
  /** How strong a bot plays; `null` for a person. */
  level: BotLevel | null;
}

/** Runs `run` once after `ms` milliseconds unless the returned function is called first. */
export interface Scheduler {
  after(ms: number, run: () => void): () => void;
}

export interface GameOptions {
  /** A number in [0, 1) used to draw who opens; tests pass a fixed one. Default: Web Crypto. */
  random?: () => number;
  /** Turn timer; tests pass a manual one. Default: `setTimeout`. */
  scheduler?: Scheduler;
  /** Server clock in integer ms; tests pass a fake. Default: `Date.now`. */
  now?: () => number;
  /** The game type a new room starts with; the Arena experience starts in `arena`. Default: `single`. */
  mode?: SeriesMode;
}

/** The most of a move a bot spends thinking, so fast turns stay playable. */
const BOT_MAX_SHARE = 0.4;

const defaultScheduler: Scheduler = {
  after(ms, run) {
    const handle = setTimeout(run, ms);
    return () => {
      clearTimeout(handle);
    };
  },
};

/** Uniform number in [0, 1) from Web Crypto, never `Math.random`. */
function secureRandom(): number {
  const [value] = crypto.getRandomValues(new Uint32Array(1));
  return (value ?? 0) / 2 ** 32;
}

/** The participant left the room while the experience was publishing: nobody to send to. */
function isUnknownParticipant(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'UNKNOWN_PARTICIPANT';
}

export function createGame(options: GameOptions = {}): Experience<GameConfiguration> {
  const random = options.random ?? secureRandom;
  const scheduler = options.scheduler ?? defaultScheduler;
  const now = options.now ?? (() => Date.now());

  let context: ExperienceContext<GameConfiguration> | undefined;
  /** Who runs the lobby, from the room configuration: with `admin` nobody seated controls the match. */
  let control: Control = 'players';
  let running = false;
  /** Seat order is insertion order: a player's index in the public state. */
  const players = new Map<string, Player>();
  /** The match in progress or just finished; `null` in the lobby. */
  let match: Match | null = null;
  /** Single match or best of 3, picked in the lobby by the game host. */
  let mode: SeriesMode = options.mode ?? 'single';
  /** The Arena in progress (mode `arena`): who plays and who waits. */
  let arena: Arena | null = null;
  /** Wins of each person in the room's Arena; they stay between matches and in the lobby, not past the room. */
  let arenaWins: Record<string, number> = {};
  /** Board size picked in the lobby by the game host. */
  let boardSize: BoardSize = BOARD_SIZE;
  /** How marks enter the board, picked in the lobby by the game host. */
  let pushStyle: PushStyle = 'classic';
  /** The game picked in the lobby by the game host: pushing the line or the Ghost game. */
  let game: GameKind = 'push';
  /** Moves each team may make, picked in the lobby by the game host; `null` without a limit. */
  let moveLimit: number | null = null;
  /** Seconds per move of the fast mode, picked in the lobby by the game host; `null` for normal turns. */
  let turnSeconds: number | null = null;
  /** The best-of-3 in progress; `null` for single matches and in the lobby. */
  let series: Series | null = null;
  let lastMove: MoveMadePayload | null = null;
  let notice: GamePublicState['notice'] = null;
  /** Server clock instant the player of the turn must move by; `null` outside a match. */
  let deadline: number | null = null;
  let cancelTimer: (() => void) | null = null;
  /** The pause before a bot plays; cancelled with the turn timer. */
  let cancelBot: (() => void) | null = null;
  let botCount = 0;
  /** The last reaction of each person and when it was sent, for the cooldown and the public state. */
  const reactionOf = new Map<string, { reaction: Reaction; n: number; at: number }>();
  let reactionCount = 0;
  /** The hint a player gave their partner for the turn in progress; it goes with the turn or after 5 s. */
  let hint: { team: Team; target: Hint; cancel: () => void } | null = null;
  /** Identifies the timer in force, so one that already fired or was cancelled does nothing. */
  let timerId = 0;

  function current(): ExperienceContext<GameConfiguration> {
    if (!context) throw new ExperienceError('EXPERIENCE_NOT_READY', 'game without context');
    return context;
  }

  function seat(participant: ParticipantInfo): Player {
    const known = players.get(participant.participantId);
    if (known) {
      known.nickname = participant.nickname;
      known.online = true;
      return known;
    }
    const player: Player = {
      nickname: participant.nickname,
      online: true,
      side: null,
      bot: false,
      level: null,
    };
    players.set(participant.participantId, player);
    return player;
  }

  function requireParticipant(command: ExperienceCommand): string {
    if (command.actor.role !== 'participant') throw new ExperienceError('COMMAND_NOT_ALLOWED');
    if (!players.has(command.actor.participantId)) {
      throw new ExperienceError('COMMAND_NOT_ALLOWED', 'unknown participant');
    }
    return command.actor.participantId;
  }

  /** The game host is the first person seated (bots never host); when they leave the next person takes over. */
  function isGameHost(participantId: string): boolean {
    if (control === 'admin') return false;
    for (const [id, player] of players) if (!player.bot) return id === participantId;
    return false;
  }

  /** Match control belongs to the game host (a participant) or to the room host of the settings (ADR-0008). */
  function requireMatchControl(command: ExperienceCommand): void {
    if (command.actor.role === 'host') return;
    if (control === 'admin') {
      throw new ExperienceError('COMMAND_NOT_ALLOWED', 'the room admin controls the match');
    }
    if (!isGameHost(command.actor.participantId)) {
      throw new ExperienceError('COMMAND_NOT_ALLOWED', 'only the host controls the match');
    }
  }

  function ids(): string[] {
    return [...players.keys()];
  }

  function lobbySeats(): Seat[] {
    return [...players].flatMap(([id, player]) => (player.side ? [{ id, team: player.side }] : []));
  }

  /** Seated people with a side, not counting bots. */
  function humanSeats(): number {
    return [...players.values()].filter((player) => player.side && !player.bot).length;
  }

  /** Who waits for the table: the queue of the match in progress, or in the lobby the people without a side. */
  function arenaQueue(): string[] {
    if (arena) return arena.queue;
    return [...players].flatMap(([id, player]) => (player.side || player.bot ? [] : [id]));
  }

  function publicState(): GamePublicState {
    const playerIds = ids();
    const mover = match?.status === 'playing' ? match.order[match.turn] : undefined;
    const sides = [...players.values()].flatMap((player) => (player.side ? [player.side] : []));
    const humanSides = [...players.values()].filter((player) => player.side && !player.bot).length;
    return {
      phase: !match ? 'lobby' : match.status === 'playing' ? 'playing' : 'finished',
      size: (match?.size ?? boardSize) as BoardSize,
      players: [...players.values()].map(({ nickname, side, online, bot, level }) => ({
        nickname,
        side,
        online,
        bot,
        level,
      })),
      board: match ? [...match.board] : [...emptyBoard(boardSize)],
      turn: mover ? playerIds.indexOf(mover.id) : null,
      winner: match?.winner ? { team: match.winner.winner, cells: match.winner.cells } : null,
      mode,
      pushStyle,
      arena:
        mode === 'arena'
          ? {
              queue: arenaQueue().map((id) => playerIds.indexOf(id)),
              wins: playerIds.map((id) => arenaWins[id] ?? 0),
              ranking: ranking({ wins: arenaWins }, playerIds).map(({ id, wins }) => ({
                seat: playerIds.indexOf(id),
                wins,
              })),
              streak: arena ? { ...arena.streak } : { X: 0, O: 0 },
            }
          : null,
      series: series
        ? {
            wins: { ...series.wins },
            played: series.played,
            champion: champion(series),
            over: seriesOver(series),
          }
        : null,
      turnSeconds,
      game: match?.game ?? game,
      vanishing:
        match?.status === 'playing' && match.game === 'ghost' && mover
          ? vanishingCell(match.marks, mover.team, match.size)
          : null,
      powers: match?.powers ? { X: { ...match.powers.X }, O: { ...match.powers.O } } : null,
      reactions: [...players.keys()].flatMap((id, seat) => {
        const last = reactionOf.get(id);
        return last ? [{ seat, reaction: last.reaction, n: last.n }] : [];
      }),
      blockedEntries:
        match?.status === 'playing' && isPushGame(match.game) && mover
          ? blockedEntries(match, mover.team)
          : [],
      control,
      moveLimit,
      movesLeft: match?.movesLeft ? { ...match.movesLeft } : null,
      draw: match?.draw ?? false,
      endedBy: match?.status === 'finished' ? match.endedBy : null,
      lastMove,
      startRefusal: match ? null : startRefusal(sides, humanSides),
      notice,
      turnEndsInMs: deadline === null ? null : Math.max(0, deadline - now()),
    };
  }

  /** Forgets the hint of the turn that ended and tells the two partners who could see it. */
  function clearHint(): void {
    if (!hint) return;
    const { team } = hint;
    hint.cancel();
    hint = null;
    for (const [id, player] of players) {
      if (player.side === team) void publishPrivate(id).catch(() => undefined);
    }
  }

  function disarmTimer(): void {
    clearHint();
    cancelTimer?.();
    cancelTimer = null;
    cancelBot?.();
    cancelBot = null;
    deadline = null;
    timerId += 1;
  }

  /** Leaves the final screen for the lobby if the host does not; the sides are kept. */
  function armResultTimer(): void {
    disarmTimer();
    const id = timerId;
    cancelTimer = scheduler.after(RESULT_MS, () => {
      void resultElapsed(id).catch(() => undefined);
    });
  }

  async function resultElapsed(id: number): Promise<void> {
    if (id !== timerId || !running || match?.status !== 'finished') return;
    disarmTimer();
    match = null;
    series = null;
    lastMove = null;
    await publishAll();
  }

  /** Between two matches of a series: the next one starts by itself if the host does not. */
  function armNextTimer(): void {
    disarmTimer();
    const id = timerId;
    deadline = now() + NEXT_MATCH_MS;
    cancelTimer = scheduler.after(NEXT_MATCH_MS, () => {
      void nextMatchElapsed(id).catch(() => undefined);
    });
  }

  async function nextMatchElapsed(id: number): Promise<void> {
    if (id !== timerId || !running || !awaitingNextMatch()) return;
    await beginNextMatch();
  }

  /** A match of an open series just ended and the next one has not started. */
  function awaitingNextMatch(): boolean {
    if (match?.status !== 'finished') return false;
    return arena !== null || (series !== null && !seriesOver(series));
  }

  /** Gives the player of the turn a fresh turn time, replacing the timer in force. */
  function armTimer(): void {
    disarmTimer();
    const id = timerId;
    const turnMs = turnSeconds === null ? TURN_MS : turnSeconds * 1000;
    deadline = now() + turnMs;
    cancelTimer = scheduler.after(turnMs, () => {
      // A failed publication must not become an unhandled rejection; the state is already consistent.
      void turnTimedOut(id).catch(() => undefined);
    });
    armBot(id, turnMs);
  }

  /** When a bot has the turn, it plays after a pause of 1 to 2 s (at most 40% of a fast move) so people can follow. */
  function armBot(id: number, turnMs: number): void {
    const mover = match?.status === 'playing' ? match.order[match.turn] : undefined;
    if (!mover || !players.get(mover.id)?.bot) return;
    const pause = Math.min(1_000 + random() * 1_000, turnMs * BOT_MAX_SHARE);
    cancelBot = scheduler.after(pause, () => {
      void botMoves(id).catch(() => undefined);
    });
  }

  async function botMoves(id: number): Promise<void> {
    if (id !== timerId || !running || match?.status !== 'playing') return;
    const mover = match.order[match.turn];
    if (!mover || !players.get(mover.id)?.bot) return;
    await commitMove(
      mover.id,
      chooseBotMove(match, mover.id, random, players.get(mover.id)?.level ?? DEFAULT_BOT_LEVEL),
    );
  }

  /** The player of the turn lost it; after `MAX_MISSED_TURNS` in a row the match ends (GDD 2.2). */
  async function turnTimedOut(id: number): Promise<void> {
    if (id !== timerId || !running || match?.status !== 'playing') return;
    const result = skipTurn(match);
    if (result.abandoned) {
      disarmTimer();
      match = null;
      series = null;
      arena = null;
      lastMove = null;
      notice = 'INACTIVITY';
      await publishAll();
      return;
    }
    match = result.match;
    // A lost turn uses a move of the team, so with a limit it can end the match.
    if (match.status === 'playing') armTimer();
    else finishRound();
    await publish();
  }

  async function publish(): Promise<void> {
    if (running) await current().updateState(publicState());
  }

  async function publishPrivate(participantId: string): Promise<void> {
    const player = players.get(participantId);
    if (!running || !player || player.bot) return;
    const state: GamePrivateState = {
      index: ids().indexOf(participantId),
      side: player.side,
      host: isGameHost(participantId),
      hint: hint && hint.team === player.side ? hint.target : null,
    };
    try {
      await current().updateParticipantState(participantId, state);
    } catch (error) {
      if (!isUnknownParticipant(error)) throw error;
    }
  }

  async function publishAll(): Promise<void> {
    await publish();
    for (const participantId of players.keys()) await publishPrivate(participantId);
  }

  async function chooseSide(command: ExperienceCommand): Promise<void> {
    const participantId = requireParticipant(command);
    if (match) throw new ExperienceError('COMMAND_NOT_ALLOWED', 'sides are picked in the lobby');
    const { side } = command.payload as { side: Team };
    (players.get(participantId) as Player).side = side;
    await publishAll();
  }

  /** Starts the match: a single one draws who opens; a series draws it for the first match only. */
  async function beginMatch(first: Team): Promise<void> {
    match = startMatch(
      lobbySeats(),
      first,
      boardSize,
      pushStyle,
      moveLimit,
      game,
      game === 'powers' ? drawPowers(random) : null,
    );
    lastMove = null;
    notice = null;
    armTimer();
    await current().emit({ type: GAME_EVENTS.matchStarted, payload: { first } });
    await publishAll();
  }

  /** Draws who opens and starts a match or a new series with the sides picked; the caller has checked the phase. */
  async function beginFresh(): Promise<void> {
    const refusal = startRefusal(
      lobbySeats().map((seatOf) => seatOf.team),
      humanSeats(),
    );
    if (refusal) throw new ExperienceError('COMMAND_NOT_ALLOWED', refusal);
    const first: Team = random() < 0.5 ? 'X' : 'O';
    series = mode === 'bestOf3' ? startSeries(first) : null;
    arena = mode === 'arena' ? openArena() : null;
    await beginMatch(first);
  }

  /** The Arena of the sides picked in the lobby; everyone without a side waits in seat order. */
  function openArena(): Arena {
    const teams: Record<Team, string[]> = { X: [], O: [] };
    for (const seatOf of lobbySeats()) teams[seatOf.team].push(seatOf.id);
    return startArena(teams, arenaQueue(), arenaWins);
  }

  /** The next match of the Arena: the losing team leaves, the queue takes its place and side. */
  async function beginNextArenaMatch(): Promise<void> {
    if (!arena) return;
    arena = rotate(arena);
    for (const player of players.values()) player.side = null;
    for (const side of ['X', 'O'] as const) {
      for (const id of arena.teams[side]) (players.get(id) as Player).side = side;
    }
    await beginMatch(random() < 0.5 ? 'X' : 'O');
  }

  /** The next match of an open series: the same seats, the other team opens. */
  async function beginNextMatch(): Promise<void> {
    if (arena) {
      await beginNextArenaMatch();
      return;
    }
    if (!series) return;
    series = nextMatch(series);
    await beginMatch(series.opener);
  }

  async function startMatchNow(command: ExperienceCommand): Promise<void> {
    requireMatchControl(command);
    if (match) throw new ExperienceError('COMMAND_NOT_ALLOWED', 'a match is already running');
    await beginFresh();
  }

  async function restartMatch(command: ExperienceCommand): Promise<void> {
    requireMatchControl(command);
    if (!match) throw new ExperienceError('COMMAND_NOT_ALLOWED', 'no match to restart');
    await beginFresh();
  }

  async function setMode(command: ExperienceCommand): Promise<void> {
    requireMatchControl(command);
    if (match) throw new ExperienceError('COMMAND_NOT_ALLOWED', 'the mode is picked in the lobby');
    const picked = (command.payload as { mode: SeriesMode }).mode;
    if (picked === 'arena' && game === 'powers') {
      throw new ExperienceError('COMMAND_NOT_ALLOWED', 'the Arena has no Powers game');
    }
    mode = picked;
    await publishAll();
  }

  async function setSize(command: ExperienceCommand): Promise<void> {
    requireMatchControl(command);
    if (match) throw new ExperienceError('COMMAND_NOT_ALLOWED', 'the size is picked in the lobby');
    boardSize = (command.payload as { size: BoardSize }).size;
    await publishAll();
  }

  async function setPushStyle(command: ExperienceCommand): Promise<void> {
    requireMatchControl(command);
    if (match)
      throw new ExperienceError('COMMAND_NOT_ALLOWED', 'the push style is picked in the lobby');
    pushStyle = (command.payload as { style: PushStyle }).style;
    await publishAll();
  }

  async function setGame(command: ExperienceCommand): Promise<void> {
    requireMatchControl(command);
    if (match) throw new ExperienceError('COMMAND_NOT_ALLOWED', 'the game is picked in the lobby');
    const picked = (command.payload as { game: GameKind }).game;
    if (picked === 'powers' && mode === 'arena') {
      throw new ExperienceError('COMMAND_NOT_ALLOWED', 'the Arena has no Powers game');
    }
    game = picked;
    // The Ghost game allows longer limits than pushing: a limit out of the new range is brought into it.
    if (moveLimit !== null) moveLimit = clampMoveLimit(moveLimit, game);
    await publishAll();
  }

  async function setMoveLimit(command: ExperienceCommand): Promise<void> {
    requireMatchControl(command);
    if (match)
      throw new ExperienceError('COMMAND_NOT_ALLOWED', 'the move limit is picked in the lobby');
    const { limit } = command.payload as { limit: number | null };
    if (limit !== null && !isValidMoveLimit(limit, game)) {
      throw new ExperienceError('COMMAND_NOT_ALLOWED', 'invalid move limit');
    }
    moveLimit = limit;
    await publishAll();
  }

  async function setTurnTime(command: ExperienceCommand): Promise<void> {
    requireMatchControl(command);
    if (match) throw new ExperienceError('COMMAND_NOT_ALLOWED', 'the time is picked in the lobby');
    const { seconds } = command.payload as { seconds: number | null };
    if (seconds !== null && !isFastTurnSeconds(seconds)) {
      throw new ExperienceError('COMMAND_NOT_ALLOWED', 'invalid turn time');
    }
    turnSeconds = seconds;
    await publishAll();
  }

  /** Seats on `side`, people and bots. */
  function seatsOn(side: Team): number {
    return [...players.values()].filter((player) => player.side === side).length;
  }

  async function addBot(command: ExperienceCommand): Promise<void> {
    requireMatchControl(command);
    if (match) throw new ExperienceError('COMMAND_NOT_ALLOWED', 'bots are added in the lobby');
    const { side } = command.payload as { side: Team };
    if (seatsOn(side) >= MAX_PER_SIDE)
      throw new ExperienceError('COMMAND_NOT_ALLOWED', 'side full');
    const taken = new Set([...players.values()].map((player) => player.nickname));
    botCount += 1;
    players.set(`bot-${String(botCount)}`, {
      nickname: pickBotName(current().locale, taken, random),
      online: true,
      side,
      bot: true,
      level: DEFAULT_BOT_LEVEL,
    });
    await publishAll();
  }

  async function setBotLevel(command: ExperienceCommand): Promise<void> {
    requireMatchControl(command);
    if (match) throw new ExperienceError('COMMAND_NOT_ALLOWED', 'bot levels change in the lobby');
    const { seat, level } = command.payload as { seat: number; level: BotLevel };
    const entry = [...players.values()][seat];
    if (!entry?.bot) throw new ExperienceError('COMMAND_NOT_ALLOWED', 'that seat is not a bot');
    entry.level = level;
    await publishAll();
  }

  async function removeBot(command: ExperienceCommand): Promise<void> {
    requireMatchControl(command);
    if (match) throw new ExperienceError('COMMAND_NOT_ALLOWED', 'bots are removed in the lobby');
    const { side } = command.payload as { side: Team };
    const last = [...players].filter(([, player]) => player.bot && player.side === side).at(-1);
    if (!last) throw new ExperienceError('COMMAND_NOT_ALLOWED', 'no bot on that side');
    players.delete(last[0]);
    await publishAll();
  }

  async function nextMatchNow(command: ExperienceCommand): Promise<void> {
    requireMatchControl(command);
    if (!awaitingNextMatch()) {
      throw new ExperienceError('COMMAND_NOT_ALLOWED', 'no series waiting for its next match');
    }
    await beginNextMatch();
  }

  async function pushMark(command: ExperienceCommand): Promise<void> {
    const participantId = requireParticipant(command);
    if (!match) throw new ExperienceError('COMMAND_NOT_ALLOWED', 'no match running');
    const entry = command.payload as { edge: 'left' | 'right' | 'top' | 'bottom'; index: number };
    if (entry.index >= match.size) {
      throw new ExperienceError('COMMAND_NOT_ALLOWED', 'entry outside the board');
    }
    await commitMove(participantId, { kind: 'push', entry });
  }

  async function usePower(command: ExperienceCommand): Promise<void> {
    const participantId = requireParticipant(command);
    await commitMove(participantId, { kind: 'power', use: command.payload as PowerUse });
  }

  async function sendReaction(command: ExperienceCommand): Promise<void> {
    const participantId = requireParticipant(command);
    if (players.get(participantId)?.bot)
      throw new ExperienceError('COMMAND_NOT_ALLOWED', 'bots do not react');
    const { reaction } = command.payload as { reaction: Reaction };
    const last = reactionOf.get(participantId);
    if (last && now() - last.at < REACTION_COOLDOWN_MS) {
      throw new ExperienceError('COMMAND_NOT_ALLOWED', 'too many reactions');
    }
    reactionCount += 1;
    reactionOf.set(participantId, { reaction, n: reactionCount, at: now() });
    await publish();
  }

  async function setHint(command: ExperienceCommand): Promise<void> {
    const participantId = requireParticipant(command);
    const mover = match?.status === 'playing' ? match.order[match.turn] : undefined;
    const sender = players.get(participantId);
    if (!match || !mover || !sender || sender.bot || sender.side !== mover.team) {
      throw new ExperienceError('COMMAND_NOT_ALLOWED', 'hints go to the partner of the turn');
    }
    if (mover.id === participantId || players.get(mover.id)?.bot) {
      throw new ExperienceError('COMMAND_NOT_ALLOWED', 'there is no partner to hint');
    }
    const target = command.payload as Hint;
    if ('cell' in target) {
      if (
        match.game !== 'ghost' ||
        target.cell >= match.size * match.size ||
        match.board[target.cell]
      ) {
        throw new ExperienceError('COMMAND_NOT_ALLOWED', 'not a free cell');
      }
    } else if (
      !isPushGame(match.game) ||
      target.index >= match.size ||
      blockedEntries(match, mover.team).some(
        (entry) => entry.edge === target.edge && entry.index === target.index,
      )
    ) {
      throw new ExperienceError('COMMAND_NOT_ALLOWED', 'not an entry that can be pushed');
    }
    hint?.cancel();
    const team = mover.team;
    const id = timerId;
    const cancel = scheduler.after(HINT_SHOWN_MS, () => {
      if (id === timerId) clearHint();
    });
    hint = { team, target, cancel };
    for (const [playerId, player] of players) {
      if (player.side === team) await publishPrivate(playerId);
    }
  }

  async function placeMarkCommand(command: ExperienceCommand): Promise<void> {
    const participantId = requireParticipant(command);
    if (!match) throw new ExperienceError('COMMAND_NOT_ALLOWED', 'no match running');
    const { cell } = command.payload as { cell: number };
    if (cell >= match.size * match.size) {
      throw new ExperienceError('COMMAND_NOT_ALLOWED', 'cell outside the board');
    }
    await commitMove(participantId, { kind: 'place', cell });
  }

  /** The match just ended: records it in the series and arms the next-match or result timer. */
  function finishRound(): void {
    if (!match) return;
    if (series) {
      series = match.winner ? recordWin(series, match.winner.winner) : recordDraw(series);
    }
    if (arena) {
      arena = recordResult(arena, match.winner?.winner ?? null);
      arenaWins = arena.wins;
    }
    if (arena || (series && !seriesOver(series))) armNextTimer();
    else armResultTimer();
  }

  /** Applies the move of `participantId` (a person or a bot), records the series and publishes. */
  async function commitMove(participantId: string, move: BotMove): Promise<void> {
    if (!match) throw new ExperienceError('COMMAND_NOT_ALLOWED', 'no match running');
    const team = match.order[match.turn]?.team as Team;
    if (move.kind === 'push') {
      const result = applyMove(match, participantId, move.entry);
      if (!result.ok) throw new ExperienceError('COMMAND_NOT_ALLOWED', result.reason);
      match = result.match;
      lastMove = {
        team,
        edge: move.entry.edge,
        index: move.entry.index,
        fallen: result.fallen,
        shifted: result.shifted,
        landedAt: result.landedAt,
        power: null,
        vanished: null,
      };
    } else if (move.kind === 'power') {
      const result = applyPower(match, participantId, move.use);
      if (!result.ok) throw new ExperienceError('COMMAND_NOT_ALLOWED', result.reason);
      match = result.match;
      lastMove = {
        team,
        edge: null,
        index: null,
        fallen: result.fallen,
        shifted: result.shifted,
        landedAt: result.landedAt,
        power: move.use.power,
        vanished: null,
      };
    } else {
      const result = applyPlace(match, participantId, move.cell);
      if (!result.ok) throw new ExperienceError('COMMAND_NOT_ALLOWED', result.reason);
      match = result.match;
      lastMove = {
        team,
        edge: null,
        index: null,
        fallen: null,
        shifted: false,
        landedAt: move.cell,
        power: null,
        vanished: result.vanished,
      };
    }
    if (match.status === 'playing') armTimer();
    else finishRound();
    await current().emit({ type: GAME_EVENTS.moveMade, payload: lastMove });
    await publish();
  }

  async function returnToLobby(command: ExperienceCommand): Promise<void> {
    requireMatchControl(command);
    if (!match) throw new ExperienceError('COMMAND_NOT_ALLOWED', 'already in the lobby');
    disarmTimer();
    match = null;
    series = null;
    arena = null;
    lastMove = null;
    notice = null;
    await publishAll();
  }

  return {
    initialize(ctx) {
      context = ctx;
      // The room form fixes where the lobby starts; with `players` in control it is only the first pick.
      const initial = initialSettings(ctx.configuration);
      control = ctx.configuration.control;
      game = initial.game;
      mode = options.mode ?? initial.mode;
      boardSize = initial.size;
      pushStyle = initial.pushStyle;
      turnSeconds = initial.turnSeconds;
      moveLimit =
        initial.moveLimit === null ? null : clampMoveLimit(initial.moveLimit, initial.game);
      for (const participant of ctx.participants) seat(participant);
      return Promise.resolve();
    },

    // Runs when the room opens, possibly with nobody in it (ADR-0008).
    async start() {
      running = true;
      await publishAll();
    },

    async handleCommand(command) {
      if (!running) throw new ExperienceError('EXPERIENCE_NOT_READY');
      // The Runtime already checked the type, the actor and the payload schema; here only the game rules.
      switch (command.type) {
        case GAME_COMMANDS.chooseSide:
          return chooseSide(command);
        case GAME_COMMANDS.start:
          return startMatchNow(command);
        case GAME_COMMANDS.push:
          return pushMark(command);
        case GAME_COMMANDS.backToLobby:
          return returnToLobby(command);
        case GAME_COMMANDS.restart:
          return restartMatch(command);
        case GAME_COMMANDS.setMode:
          return setMode(command);
        case GAME_COMMANDS.setPushStyle:
          return setPushStyle(command);
        case GAME_COMMANDS.setMoveLimit:
          return setMoveLimit(command);
        case GAME_COMMANDS.setGame:
          return setGame(command);
        case GAME_COMMANDS.usePower:
          return usePower(command);
        case GAME_COMMANDS.setHint:
          return setHint(command);
        case GAME_COMMANDS.sendReaction:
          return sendReaction(command);
        case GAME_COMMANDS.place:
          return placeMarkCommand(command);
        case GAME_COMMANDS.addBot:
          return addBot(command);
        case GAME_COMMANDS.setBotLevel:
          return setBotLevel(command);
        case GAME_COMMANDS.removeBot:
          return removeBot(command);
        case GAME_COMMANDS.setTurnTime:
          return setTurnTime(command);
        case GAME_COMMANDS.setSize:
          return setSize(command);
        case GAME_COMMANDS.nextMatch:
          return nextMatchNow(command);
        default:
          throw new ExperienceError('INVALID_COMMAND', `unknown command ${command.type}`);
      }
    },

    // A newcomer takes a seat without a side. During a match they wait for the next one (GDD, Q9).
    async participantJoined(participant) {
      const known = players.has(participant.participantId);
      seat(participant);
      // In the Arena a newcomer takes the end of the queue.
      if (arena && !known) arena = joinQueue(arena, participant.participantId);
      await publishAll();
    },

    // Leaving ends a match the player took part in and goes back to the lobby (GDD, Q8). Seats are renumbered.
    async participantLeft(participantId) {
      const wasPlaying = match?.order.some((seatOf) => seatOf.id === participantId) ?? false;
      players.delete(participantId);
      reactionOf.delete(participantId);
      arenaWins = Object.fromEntries(
        Object.entries(arenaWins).filter(([person]) => person !== participantId),
      );
      if (arena) arena = leaveArena(arena, participantId);
      if (wasPlaying) {
        disarmTimer();
        match = null;
        series = null;
        arena = null;
        lastMove = null;
        notice = null;
      }
      await publishAll();
    },

    async participantDisconnected(participantId) {
      const player = players.get(participantId);
      if (player) player.online = false;
      await publish();
    },

    // The private state is enough for a player to resume after reconnecting.
    async participantReconnected(participant) {
      seat(participant);
      await publish();
      await publishPrivate(participant.participantId);
    },

    stop() {
      running = false;
      disarmTimer();
      return Promise.resolve();
    },

    dispose() {
      running = false;
      disarmTimer();
      players.clear();
      match = null;
      return Promise.resolve();
    },
  };
}
