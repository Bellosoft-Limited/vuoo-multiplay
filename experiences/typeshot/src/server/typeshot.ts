// TypeShot server module: all authority lives here. The server draws a seed per round, the phone
// and the server run the same deterministic simulation from it, and the phone only sends keystrokes
// with relative timestamps. The server replays them and decides hits, misses, escapes, score and
// statistics; nothing the phone computes is ever read. State lives only in instance memory and is
// published only through the SDK context.
import {
  ExperienceError,
  type Experience,
  type ExperienceCommand,
  type ExperienceContext,
  type ParticipantInfo,
} from '@vuoo/experience-sdk';

import { repertoireFor } from '../content/repertoires.js';
import {
  TYPESHOT_COMMANDS,
  TYPESHOT_EVENTS,
  type GameFinishedPayload,
  type KeysTypedPayload,
  type RoundResetPayload,
  type RoundSummary,
  type TypeshotConfiguration,
  type TypeshotPrivateState,
  type TypeshotPublicState,
  type WordDestroyedPayload,
} from '../contracts.js';
import { lookFor, type Look } from '../rules/look.js';
import { seedFromRandom } from '../rules/random.js';
import { buildSchedule, type Schedule } from '../rules/schedule.js';
import {
  advance,
  applyKey,
  createRound,
  summaryOf,
  type RoundState,
  type SimulationFact,
} from '../rules/simulation.js';
import { addKill, emptyStats, type RoundStats } from '../rules/stats.js';

/** A key timestamped further ahead than this past the server's elapsed time is impossible. */
export const EARLY_MS = 250;
/** Minimum gap between two accepted keys of the same player. */
export const MIN_KEY_GAP_MS = 20;
/** Maximum accepted keys per player inside any sliding window of one second. */
export const MAX_KEYS_PER_SECOND = 20;
/** Tick period; above `TICK_FULL_RATE_PLAYERS` players the public state goes out every other tick. */
export const TICK_MS = 500;
export const TICK_FULL_RATE_PLAYERS = 40;

/** The round a player is in (or has just finished): schedule, authoritative state and key log. */
interface ActiveRound {
  seed: number;
  /** Server clock (ms) at `game.start`; keys are relative to it. */
  startedAt: number;
  schedule: Schedule;
  state: RoundState;
  /** Accepted keys in order, as sent to the phone for a rebuild. */
  keys: [string, number][];
  accepted: number;
  dropped: number;
  /** Instants of the accepted keys inside the last second (sliding window). */
  recentAt: number[];
}

interface Player {
  nickname: string;
  look: Look;
  online: boolean;
  /** Rounds finished since the last reset. */
  rounds: number;
  /** Words destroyed since the last reset. */
  kills: number;
  last: RoundSummary | null;
  best: RoundSummary | null;
  round: ActiveRound | null;
}

/** Server randomness through Web Crypto (global in Node and browsers), without a Node module. */
export function secureRandom(): number {
  const [value = 0] = globalThis.crypto.getRandomValues(new Uint32Array(1));
  return value / 2 ** 32;
}

/** The participant left the room while the experience was publishing: nobody to send to. */
function isUnknownParticipant(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'UNKNOWN_PARTICIPANT';
}

const isFinished = (round: ActiveRound): boolean => round.state.finishedAt !== null;

export interface TypeshotOptions {
  /** Randomness source for the round seeds; tests pass a deterministic one. Default: `secureRandom`. */
  random?: () => number;
  /** Server clock in integer ms; tests pass a controlled one. Default: `Date.now`. */
  now?: () => number;
}

export function createTypeshot(options: TypeshotOptions = {}): Experience<TypeshotConfiguration> {
  const random = options.random ?? secureRandom;
  const now = options.now ?? (() => Date.now());

  let context: ExperienceContext<TypeshotConfiguration> | undefined;
  let started = false;
  let roundNumber = 1;
  let nextLook = 0;
  const players = new Map<string, Player>();
  let stats: RoundStats = emptyStats();
  /** Public state changed since its last publication. */
  let dirty = false;
  let interval: ReturnType<typeof setInterval> | undefined;
  let ticking = false;
  let tickCount = 0;

  function current(): ExperienceContext<TypeshotConfiguration> {
    if (!context) throw new ExperienceError('EXPERIENCE_NOT_READY', 'TypeShot without context');
    return context;
  }

  const config = () => current().configuration;
  /** Word repertoire of the room locale, chosen on the server from `ExperienceContext.locale`. */
  const repertoire = () => {
    const { locale } = current();
    const found = repertoireFor(locale);
    if (!found)
      throw new ExperienceError(
        'EXPERIENCE_NOT_READY',
        `TypeShot has no word repertoire for ${locale}`,
      );
    return found;
  };
  /** Read at publish time: STOP or DISPOSE may have happened while a tick was awaiting. */
  const active = () => started && context !== undefined;

  function createPlayer(nickname: string): Player {
    return {
      nickname,
      look: lookFor(nextLook++),
      online: true,
      rounds: 0,
      kills: 0,
      last: null,
      best: null,
      round: null,
    };
  }

  /** Player by id; a command from someone whose join notice has not arrived yet creates one. */
  function playerOf(participantId: string): Player {
    let player = players.get(participantId);
    if (!player) {
      const known = context?.participants.find((p) => p.participantId === participantId);
      player = createPlayer(known?.nickname ?? '');
      players.set(participantId, player);
      dirty = true;
    }
    return player;
  }

  function publicState(): TypeshotPublicState {
    const ranking: TypeshotPublicState['ranking'] = [];
    for (const [id, player] of players) {
      const round = player.round;
      const summary = round ? summaryOf(round.state) : player.last;
      ranking.push({
        id,
        nick: player.nickname,
        c: player.look.c,
        s: player.look.s,
        st: round ? (isFinished(round) ? 'over' : 'playing') : 'idle',
        on: player.online,
        score: summary?.score ?? 0,
        best: player.best?.score ?? 0,
        words: summary?.words ?? 0,
        missed: summary?.missed ?? 0,
        acc: summary?.accuracy ?? 100,
      });
    }
    return {
      roundNumber,
      ranking,
      stats: {
        kills: stats.kills,
        categories: { ...stats.categories },
        patterns: { ...stats.patterns },
        recent: stats.recent.map((entry) => ({ ...entry })),
      },
    };
  }

  function privateState(player: Player): TypeshotPrivateState {
    const round = player.round;
    return {
      look: { ...player.look },
      roundNumber,
      round: round
        ? {
            seed: round.seed,
            startedAt: round.startedAt,
            keys: round.keys.map(([key, at]) => [key, at]),
            accepted: round.accepted,
            dropped: round.dropped,
            finished: isFinished(round),
          }
        : null,
      last: player.last ? { ...player.last } : null,
      best: player.best ? { ...player.best } : null,
    };
  }

  async function publishPublic(): Promise<void> {
    dirty = false;
    await current().updateState(publicState());
  }

  function publishPlayer(participantId: string, player: Player): Promise<void> {
    return current().updateParticipantState(participantId, privateState(player));
  }

  /** Publishes without bringing the experience down when the participant already left the room. */
  async function publishPlayerIfPresent(participantId: string, player: Player): Promise<void> {
    try {
      await publishPlayer(participantId, player);
    } catch (error) {
      if (!isUnknownParticipant(error)) throw error;
    }
  }

  /**
   * Folds simulation facts into the player and the room statistics, synchronously, and returns
   * the events to emit afterwards. Spawns change nothing visible; everything else marks the
   * public state dirty.
   */
  function fold(
    participantId: string,
    player: Player,
    round: ActiveRound,
    facts: readonly SimulationFact[],
  ): { events: { type: string; payload: unknown }[]; finished: boolean; escaped: boolean } {
    const events: { type: string; payload: unknown }[] = [];
    let finished = false;
    let escaped = false;
    for (const fact of facts) {
      if (fact.kind === 'spawned') continue;
      dirty = true;
      if (fact.kind === 'destroyed') {
        const scheduled = round.schedule.words[fact.index];
        if (!scheduled) continue;
        const info = repertoire().info.get(scheduled.word);
        const categories = info ? [...info.categories] : [];
        const patterns = info ? [...info.patterns] : [];
        player.kills += 1;
        stats = addKill(stats, {
          nick: player.nickname,
          word: scheduled.word,
          categories,
          patterns,
          msPerLetter: fact.msPerLetter,
        });
        const payload: WordDestroyedPayload = {
          participantId,
          word: scheduled.word,
          level: scheduled.level,
          categories,
          patterns,
          msPerLetter: fact.msPerLetter,
        };
        events.push({ type: TYPESHOT_EVENTS.wordDestroyed, payload });
      } else if (fact.kind === 'escaped') {
        escaped = true;
      } else if (fact.kind === 'finished') {
        finished = true;
        const summary = fact.summary;
        player.rounds += 1;
        player.last = summary;
        if (!player.best || summary.score > player.best.score) player.best = summary;
        const payload: GameFinishedPayload = {
          participantId,
          score: summary.score,
          words: summary.words,
          missed: summary.missed,
          accuracy: summary.accuracy,
        };
        events.push({ type: TYPESHOT_EVENTS.gameFinished, payload });
      }
    }
    return { events, finished, escaped };
  }

  async function startGame(participantId: string): Promise<void> {
    const player = playerOf(participantId);
    const seed = seedFromRandom(random);
    const schedule = buildSchedule(seed, { wordsPerGame: config().wordsPerGame }, repertoire());
    // An active round is replaced: at an event a player may restart at will.
    player.round = {
      seed,
      startedAt: now(),
      schedule,
      state: createRound(schedule),
      keys: [],
      accepted: 0,
      dropped: 0,
      recentAt: [],
    };
    dirty = true;
    await publishPlayer(participantId, player);
  }

  /** True when the player already has MAX_KEYS_PER_SECOND accepted keys in the second before `at`. */
  function windowFull(round: ActiveRound, at: number): boolean {
    round.recentAt = round.recentAt.filter((t) => t > at - 1000);
    return round.recentAt.length >= MAX_KEYS_PER_SECOND;
  }

  async function typeKeys(participantId: string, payload: KeysTypedPayload): Promise<void> {
    const player = playerOf(participantId);
    const round = player.round;
    if (!round || isFinished(round)) {
      throw new ExperienceError('COMMAND_NOT_ALLOWED', 'no round in progress');
    }
    // A key ahead of the server's clock is impossible for an honest phone: refuse the whole batch.
    const elapsed = now() - round.startedAt;
    if (payload.keys.some((entry) => entry.at > elapsed + EARLY_MS)) {
      throw new ExperienceError('INVALID_COMMAND', 'key timestamped in the future');
    }
    // Move the late horizon exactly as the tick does, so the documented bound (a key may be
    // backdated by at most `lateToleranceMs`) holds between ticks too; escapes due by the horizon
    // happen before the keys, as in the simulation's tie-break.
    const horizon = Math.max(round.state.time, elapsed - config().lateToleranceMs);
    const facts: SimulationFact[] = advance(round.state, horizon);
    for (const { key, at } of payload.keys) {
      const lastAt = round.keys.at(-1)?.[1];
      const stale = at < round.state.time;
      const tooFast = lastAt !== undefined && at - lastAt < MIN_KEY_GAP_MS;
      if (stale || tooFast || windowFull(round, at)) {
        round.dropped += 1;
        continue;
      }
      facts.push(...applyKey(round.state, key, at));
      round.keys.push([key, at]);
      round.accepted += 1;
      round.recentAt.push(at);
    }
    const folded = fold(participantId, player, round, facts);
    for (const event of folded.events) await current().emit(event);
    // Every key of the batch was accepted or dropped, so the private state (key log, counters)
    // changed: publish it once per batch, never per key. Keeping the published private state
    // current is what lets the reconnection snapshot rebuild the round and what the conformance
    // suite requires (QA-S08 compares the private state across disconnect and reconnect).
    await publishPlayer(participantId, player);
  }

  async function resetRound(): Promise<void> {
    roundNumber += 1;
    for (const [participantId, player] of players) {
      if (!player.online) players.delete(participantId);
    }
    for (const player of players.values()) {
      player.last = null;
      player.best = null;
      player.kills = 0;
      player.rounds = 0;
      player.round = null;
    }
    stats = emptyStats();
    const payload: RoundResetPayload = { roundNumber };
    await current().emit({ type: TYPESHOT_EVENTS.roundReset, payload });
    await publishPublic();
    for (const [participantId, player] of players) {
      await publishPlayerIfPresent(participantId, player);
    }
  }

  /**
   * Periodic advance of every active round up to the late-tolerance horizon, so escapes and
   * finishes of silent players are detected. Mutates synchronously, then publishes. Publication
   * errors are swallowed: after STOP or DISPOSE there may be nobody to publish to.
   */
  async function tick(): Promise<void> {
    if (!started || ticking || !context) return;
    ticking = true;
    try {
      tickCount += 1;
      const t = now();
      const tolerance = config().lateToleranceMs;
      const pending: {
        participantId: string;
        player: Player;
        events: { type: string; payload: unknown }[];
        finished: boolean;
      }[] = [];
      for (const [participantId, player] of players) {
        const round = player.round;
        if (!round || isFinished(round)) continue;
        const horizon = Math.max(round.state.time, t - round.startedAt - tolerance);
        const facts = advance(round.state, horizon);
        if (facts.length === 0) continue;
        const folded = fold(participantId, player, round, facts);
        if (folded.events.length || folded.finished) {
          pending.push({ participantId, player, events: folded.events, finished: folded.finished });
        }
      }
      const ctx = context;
      for (const entry of pending) {
        for (const event of entry.events) await ctx.emit(event);
        // A round concluded by the clock alone still carries new `last`/`best` to the phone.
        if (entry.finished) await publishPlayerIfPresent(entry.participantId, entry.player);
      }
      const throttled = players.size > TICK_FULL_RATE_PLAYERS && tickCount % 2 === 1;
      if (dirty && !throttled && active()) await publishPublic();
    } catch {
      // Publication after STOP/DISPOSE, or a participant gone meanwhile: nothing to recover.
    } finally {
      ticking = false;
    }
  }

  function clearTick(): void {
    if (interval !== undefined) clearInterval(interval);
    interval = undefined;
  }

  async function addPlayer(participant: ParticipantInfo): Promise<void> {
    const existing = players.get(participant.participantId);
    const player = existing ?? createPlayer(participant.nickname);
    if (!existing) players.set(participant.participantId, player);
    if (participant.nickname) player.nickname = participant.nickname;
    player.online = true;
    dirty = true;
    if (started) await publishPlayerIfPresent(participant.participantId, player);
  }

  function participantOf(command: ExperienceCommand): string {
    // The Runtime only lets the declared role through; the check narrows the actor type.
    if (command.actor.role !== 'participant') {
      throw new ExperienceError('INVALID_COMMAND', `${command.type} without participant`);
    }
    return command.actor.participantId;
  }

  return {
    initialize(received) {
      context = received;
      for (const participant of received.participants) {
        players.set(participant.participantId, createPlayer(participant.nickname));
      }
      return Promise.resolve();
    },

    async start() {
      started = true;
      await publishPublic();
      for (const [participantId, player] of players) {
        await publishPlayerIfPresent(participantId, player);
      }
      if (interval === undefined) interval = setInterval(() => void tick(), TICK_MS);
    },

    async handleCommand(command) {
      switch (command.type) {
        case TYPESHOT_COMMANDS.gameStart:
          return startGame(participantOf(command));
        case TYPESHOT_COMMANDS.keysTyped:
          // Payload already validated and normalised by the Runtime with `keysTypedPayloadSchema`.
          return typeKeys(participantOf(command), command.payload as KeysTypedPayload);
        case TYPESHOT_COMMANDS.roundReset:
          return resetRound();
        default:
          throw new ExperienceError('INVALID_COMMAND', command.type);
      }
    },

    participantJoined: addPlayer,
    // Whoever returns keeps look, round and best; the reconnection snapshot carries the private state.
    participantReconnected: addPlayer,
    participantDisconnected(participantId) {
      const player = players.get(participantId);
      if (player) {
        player.online = false;
        dirty = true;
      }
      return Promise.resolve();
    },
    // Definitive exit (left, or the resume window expired): the identifier never comes back. The ranking row and
    // the kill-feed entries go with it, and the public state is published at once so the nickname vanishes
    // from the Display (ADR-0012); the aggregate counters stay.
    async participantLeft(participantId) {
      const player = players.get(participantId);
      if (!player) return;
      players.delete(participantId);
      stats = { ...stats, recent: stats.recent.filter((entry) => entry.nick !== player.nickname) };
      dirty = true;
      if (active()) await publishPublic();
    },

    stop() {
      clearTick();
      started = false;
      return Promise.resolve();
    },

    dispose() {
      clearTick();
      started = false;
      players.clear();
      context = undefined;
      return Promise.resolve();
    },
  };
}
