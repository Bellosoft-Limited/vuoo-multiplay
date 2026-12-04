// The race state machine (GDD §2, §3, §8, §13): seats and lanes, lobby → countdown → racing → results → lobby, the
// end rules, ranking, best laps, the room leaderboard and, when the room turns them on, power-ups. Pure: time is the integer step counter `tick` (60 per second),
// advanced only by `stepRace`; the server adapter owns the clock, publishing and errors.
import {
  SUPERAUTORAMA_EVENTS,
  THROTTLE_MAX,
  TICKS_PER_SECOND,
  WIRE_SCALE,
  type BananaResolvedPayload,
  type CarDeslottedPayload,
  type CarStatus,
  type DeslotCause,
  type FinishRule,
  type LapCompletedPayload,
  type PowerUpAwardedPayload,
  type PowerUpUsedPayload,
  type RaceAbortedPayload,
  type RaceFinishedPayload,
  type RacePhase,
  type RaceStartedPayload,
  type SuperautoramaPrivateState,
  type SuperautoramaPublicState,
  type ThrottleMode,
} from '../contracts.js';
import {
  createCarPhysics,
  deslotCar,
  lapOf,
  msToTicks,
  stepCar,
  ticksToMs,
  type CarPhysics,
} from './physics.js';
import {
  activate,
  bananaLandingS,
  bananaOutcome,
  clearPowerUps,
  createCarPowerUps,
  createRng,
  crossedBanana,
  drawPlace,
  drawPowerUp,
  nextRandom,
  tickEffects,
  type Banana,
  type CarPowerUps,
  type DrawPlace,
  type Rng,
} from './powerups.js';
import { wrapS, type TrackGeometry } from './track.js';

/** Countdown lights 3-2-1-go. */
export const COUNTDOWN_TICKS = 3 * TICKS_PER_SECOND;
/** How long the results stay up before the lobby returns. */
export const RESULTS_TICKS = 10 * TICKS_PER_SECOND;
/**
 * A disconnected car keeps holding the race open this long (a locked screen, a Wi-Fi blip); after a continuous
 * disconnection this long it stops holding it. A reconnection in time resets it.
 */
export const DISCONNECT_GRACE_TICKS = 15 * TICKS_PER_SECOND;

/** The part of the room configuration the race needs. */
export interface RaceSettings {
  lanes: number;
  laps: number;
  difficulty: number;
  deslotPenaltyMs: number;
  finish: FinishRule;
  graceMs: number;
  /** `hold` phones only send 0 or full throttle; the server enforces it. */
  throttleMode: ThrottleMode;
  /** Power-ups (GDD §13) on or off. */
  powerUps: boolean;
}

interface Seat {
  participantId: string;
  nickname: string;
  lane: number;
  online: boolean;
  /** Tick of the disconnection while offline; `null` while online. */
  offlineSinceTick: number | null;
  /** Highest throttle `seq` accepted from this phone; reset when it reconnects (a reloaded phone counts again). */
  seq: number;
}

interface Waiting {
  participantId: string;
  nickname: string;
  online: boolean;
}

interface Car {
  participantId: string;
  /** Emptied when the player leaves the room (ADR-0012). */
  nickname: string;
  lane: number;
  physics: CarPhysics;
  /** Last throttle level received; applies from "go". */
  throttle: number;
  status: CarStatus;
  /** The player left the room during this race: DNF, and the lane frees when the race ends. */
  left: boolean;
  lapStartTick: number;
  bestLapTicks: number | null;
  finishTick: number | null;
  powerUps: CarPowerUps;
  /** What deslotted the car, while it is off. */
  offCause: DeslotCause | null;
}

interface Result {
  participantId: string;
  nickname: string;
  lane: number;
  position: number;
  raceTicks: number | null;
  bestLapTicks: number | null;
}

interface BestLap {
  /** `null` once the player left the room: the entry stays, without who set it (ADR-0012). */
  participantId: string | null;
  nickname: string;
  lane: number;
  lapTicks: number;
}

export interface Race {
  readonly settings: RaceSettings;
  readonly track: TrackGeometry;
  phase: RacePhase;
  raceId: number;
  /** Steps simulated by this room; only advances outside the lobby. */
  tick: number;
  goTick: number | null;
  graceEndTick: number | null;
  resultsEndTick: number | null;
  /** By participant; a seat is kept for the whole room session. */
  readonly seats: Map<string, Seat>;
  /** In arrival order. */
  waiting: Waiting[];
  /** Cars of the current race, in lane order; empty in the lobby. */
  cars: Car[];
  /** Lanes of cars whose player left during the race: not free until the race ends. */
  readonly heldLanes: Set<number>;
  results: Result[] | null;
  /** Room leaderboard, fastest first. */
  bestLaps: BestLap[];
  /** Bananas on the track in the current race. */
  bananas: Banana[];
  /** Draws power-ups; seeded once for the room. */
  readonly rng: Rng;
}

/** What the screens are told about; the adapter emits each as is. */
export type RaceEvent =
  | { type: typeof SUPERAUTORAMA_EVENTS.raceStarted; payload: RaceStartedPayload }
  | { type: typeof SUPERAUTORAMA_EVENTS.carDeslotted; payload: CarDeslottedPayload }
  | { type: typeof SUPERAUTORAMA_EVENTS.lapCompleted; payload: LapCompletedPayload }
  | { type: typeof SUPERAUTORAMA_EVENTS.raceFinished; payload: RaceFinishedPayload }
  | { type: typeof SUPERAUTORAMA_EVENTS.raceAborted; payload: RaceAbortedPayload }
  | { type: typeof SUPERAUTORAMA_EVENTS.powerUpAwarded; payload: PowerUpAwardedPayload }
  | { type: typeof SUPERAUTORAMA_EVENTS.powerUpUsed; payload: PowerUpUsedPayload }
  | { type: typeof SUPERAUTORAMA_EVENTS.bananaResolved; payload: BananaResolvedPayload };

/** A command the race refuses now (`COMMAND_NOT_ALLOWED`). */
export interface RaceRefusal {
  refused: string;
}

/** `seed` feeds the power-up draw; the server picks one per room. */
export function createRace(settings: RaceSettings, track: TrackGeometry, seed = 0): Race {
  return {
    settings,
    track,
    phase: 'lobby',
    raceId: 0,
    tick: 0,
    goTick: null,
    graceEndTick: null,
    resultsEndTick: null,
    seats: new Map(),
    waiting: [],
    cars: [],
    heldLanes: new Set(),
    results: null,
    bestLaps: [],
    bananas: [],
    rng: createRng(seed),
  };
}

const inProgress = (race: Race) => race.phase === 'countdown' || race.phase === 'racing';

/** Lowest lane neither seated nor held by a car whose player left mid-race; `null` when the track is full. */
function freeLane(race: Race): number | null {
  const used = new Set([...race.seats.values()].map((seat) => seat.lane));
  for (let lane = 0; lane < race.settings.lanes; lane += 1) {
    if (!used.has(lane) && !race.heldLanes.has(lane)) return lane;
  }
  return null;
}

/** Fills free lanes with whoever has waited longest. */
function promoteWaiting(race: Race): void {
  while (race.waiting.length > 0) {
    const lane = freeLane(race);
    if (lane === null) return;
    const next = race.waiting.shift();
    if (!next) return;
    race.seats.set(next.participantId, {
      ...next,
      lane,
      seq: -1,
      offlineSinceTick: next.online ? null : race.tick,
    });
  }
}

/**
 * A participant joined or came back: the same lane as before, a free lane, or the waiting list. Whoever takes a
 * lane during a race waits in the lobby for the next one (cars are fixed at the start).
 */
export function connectParticipant(
  race: Race,
  participant: { participantId: string; nickname: string },
): void {
  const seat = race.seats.get(participant.participantId);
  if (seat) {
    seat.online = true;
    seat.offlineSinceTick = null;
    seat.nickname = participant.nickname;
    seat.seq = -1;
    return;
  }
  const waiting = race.waiting.find((entry) => entry.participantId === participant.participantId);
  if (waiting) {
    waiting.online = true;
    waiting.nickname = participant.nickname;
    return;
  }
  const lane = freeLane(race);
  if (lane === null) {
    race.waiting.push({ ...participant, online: true });
    return;
  }
  race.seats.set(participant.participantId, {
    ...participant,
    lane,
    online: true,
    offlineSinceTick: null,
    seq: -1,
  });
}

/** A short disconnection: the seat stays; the car loses its throttle and slows to a stop. */
export function disconnectParticipant(race: Race, participantId: string): void {
  const seat = race.seats.get(participantId);
  if (seat?.online) {
    seat.online = false;
    seat.offlineSinceTick = race.tick;
  }
  const waiting = race.waiting.find((entry) => entry.participantId === participantId);
  if (waiting) waiting.online = false;
  const car = race.cars.find((candidate) => candidate.participantId === participantId);
  if (car) car.throttle = 0;
}

/**
 * The participant left the room: gone from seats and waiting list. In the lobby the lane frees at once; a car in a
 * countdown or race is DNF and holds its lane until the race ends. Nicknames are dropped everywhere (ADR-0012).
 */
export function removeParticipant(race: Race, participantId: string): void {
  race.waiting = race.waiting.filter((entry) => entry.participantId !== participantId);
  const seat = race.seats.get(participantId);
  race.seats.delete(participantId);
  const car = race.cars.find((candidate) => candidate.participantId === participantId);
  if (car) {
    car.nickname = '';
    car.throttle = 0;
    if (inProgress(race)) {
      car.left = true;
      clearPowerUps(car.powerUps);
      if (car.status !== 'fin') car.status = 'dnf';
      race.heldLanes.add(car.lane);
    }
  }
  for (const result of race.results ?? []) {
    if (result.participantId === participantId) result.nickname = '';
  }
  for (const entry of race.bestLaps) {
    if (entry.participantId === participantId) {
      entry.participantId = null;
      entry.nickname = '';
    }
  }
  if (seat) promoteWaiting(race);
}

/** Host action: from the lobby, with at least one player in a lane. */
export function startRace(race: Race): RaceEvent | RaceRefusal {
  if (race.phase !== 'lobby') return { refused: `race.start in ${race.phase}` };
  const seats = [...race.seats.values()].sort((a, b) => a.lane - b.lane);
  if (seats.length === 0) return { refused: 'nobody in a lane' };
  race.raceId += 1;
  race.phase = 'countdown';
  race.goTick = race.tick + COUNTDOWN_TICKS;
  race.graceEndTick = null;
  race.resultsEndTick = null;
  race.results = null;
  race.cars = seats.map((seat) => ({
    participantId: seat.participantId,
    nickname: seat.nickname,
    lane: seat.lane,
    physics: createCarPhysics(),
    throttle: 0,
    status: 'run',
    left: false,
    lapStartTick: race.goTick ?? race.tick,
    bestLapTicks: null,
    finishTick: null,
    powerUps: createCarPowerUps(),
    offCause: null,
  }));
  race.bananas = [];
  return {
    type: SUPERAUTORAMA_EVENTS.raceStarted,
    payload: {
      raceId: race.raceId,
      lanes: race.cars.map((car) => ({ participantId: car.participantId, lane: car.lane })),
    },
  };
}

function backToLobby(race: Race): void {
  race.phase = 'lobby';
  race.cars = [];
  race.results = null;
  race.goTick = null;
  race.graceEndTick = null;
  race.resultsEndTick = null;
  race.heldLanes.clear();
  race.bananas = [];
  promoteWaiting(race);
}

/** Host action: from the countdown or the race; no results, and this race's best laps are discarded. */
export function abortRace(race: Race): RaceEvent | RaceRefusal {
  if (!inProgress(race)) return { refused: `race.abort in ${race.phase}` };
  const raceId = race.raceId;
  backToLobby(race);
  return { type: SUPERAUTORAMA_EVENTS.raceAborted, payload: { raceId } };
}

/**
 * The phone's throttle. Allowed only in the countdown (stored, applies from "go") and the race, from a player with a
 * car in it. A `seq` not newer than the last accepted one is ignored.
 */
export function setThrottle(
  race: Race,
  participantId: string,
  level: number,
  seq: number,
): 'applied' | 'ignored' | RaceRefusal {
  if (!inProgress(race)) return { refused: `throttle in ${race.phase}` };
  const car = race.cars.find((candidate) => candidate.participantId === participantId);
  const seat = race.seats.get(participantId);
  if (!car || car.left || !seat) return { refused: 'no car in this race' };
  if (seq <= seat.seq) return 'ignored';
  seat.seq = seq;
  const clamped = Math.min(THROTTLE_MAX, Math.max(0, Math.trunc(level)));
  // A `hold` room has two levels: any press is full throttle, so a modified phone cannot cruise in between.
  car.throttle = race.settings.throttleMode === 'hold' && clamped > 0 ? THROTTLE_MAX : clamped;
  return 'applied';
}

/**
 * Race order of two cars: finished cars by finish time, then unfinished cars by distance, then cars whose player left.
 * Negative when `a` is ahead; 0 for a dead heat (same group, same finish step, same distance), which no lane breaks.
 */
function compareCars(a: Car, b: Car): number {
  const group = (car: Car) => (car.finishTick !== null ? 0 : car.left ? 2 : 1);
  const byGroup = group(a) - group(b);
  if (byGroup !== 0) return byGroup;
  if (a.finishTick !== null && b.finishTick !== null && a.finishTick !== b.finishTick) {
    return a.finishTick - b.finishTick;
  }
  // Same step: whoever went further past the line crossed it first.
  return b.physics.s - a.physics.s;
}

/** The cars in race order; tied cars are listed by lane, but only for a stable display order. */
function ranking(race: Race): Car[] {
  return [...race.cars].sort((a, b) => compareCars(a, b) || a.lane - b.lane);
}

/** Position of every car: 1 + the cars strictly ahead, so tied cars share a position (1, 1, 3). */
function positionsOf(race: Race): Map<Car, number> {
  return new Map(
    race.cars.map((car) => [
      car,
      1 + race.cars.filter((other) => compareCars(other, car) < 0).length,
    ]),
  );
}

function lapsDone(race: Race, car: Car): number {
  return Math.min(race.settings.laps, lapOf(car.physics.s, race.track.length));
}

const racing = (car: Car) => car.status === 'run' || car.status === 'off';

/** Cars still racing (`run` or `off`) strictly ahead of and strictly behind `car`: its place for the draw. */
function placeOf(race: Race, car: Car): DrawPlace {
  const others = race.cars.filter((other) => other !== car && racing(other));
  const ahead = others.filter((other) => compareCars(other, car) < 0).length;
  const behind = others.filter((other) => compareCars(other, car) > 0).length;
  return drawPlace(ahead, behind);
}

/**
 * The banana's target: the nearest car strictly ahead that is still racing. Cars tied there are picked by the race's
 * generator, so no lane is the usual target. `null` with nobody ahead.
 */
function bananaTarget(race: Race, car: Car): Car | null {
  const ahead = race.cars.filter((other) => racing(other) && compareCars(other, car) < 0);
  if (ahead.length === 0) return null;
  const nearest = Math.min(...ahead.map((other) => other.physics.s));
  const tied = ahead.filter((other) => other.physics.s === nearest);
  return tied[Math.floor(nextRandom(race.rng) * tied.length)] ?? tied[0] ?? null;
}

function deslotEvent(race: Race, car: Car, cause: DeslotCause): RaceEvent {
  return {
    type: SUPERAUTORAMA_EVENTS.carDeslotted,
    payload: {
      raceId: race.raceId,
      participantId: car.participantId,
      lane: car.lane,
      lap: lapsDone(race, car),
      s: wrapS(car.physics.s, race.track.length),
      cause,
    },
  };
}

/** The first banana of the car's lane passed in this step, if any: a shield takes it, else speed decides. */
function resolveBanana(
  race: Race,
  car: Car,
  from: number,
  deslotted: boolean,
  penaltyTicks: number,
  events: RaceEvent[],
): void {
  const index = crossedBanana(race.bananas, car.lane, from, car.physics.s);
  if (index < 0) return;
  race.bananas.splice(index, 1);
  // A car that flew off a curve in the same step is already off: the banana is gone, without a second penalty.
  const outcome = deslotted ? 'hit' : bananaOutcome(car.physics.v, car.powerUps.shieldTicks > 0);
  if (outcome === 'blocked') car.powerUps.shieldTicks = 0;
  events.push({
    type: SUPERAUTORAMA_EVENTS.bananaResolved,
    payload: { raceId: race.raceId, lane: car.lane, outcome },
  });
  if (outcome !== 'hit' || deslotted) return;
  deslotCar(car.physics, penaltyTicks);
  car.offCause = 'banana';
  car.status = car.physics.off ? 'off' : 'run';
  events.push(deslotEvent(race, car, 'banana'));
}

/** A lap completed with laps still to go: a car holding nothing draws a power-up by its place. */
function award(race: Race, car: Car, place: DrawPlace, events: RaceEvent[]): void {
  if (!race.settings.powerUps || car.powerUps.held !== null) return;
  const kind = drawPowerUp(race.rng, place);
  car.powerUps.held = kind;
  events.push({
    type: SUPERAUTORAMA_EVENTS.powerUpAwarded,
    payload: {
      raceId: race.raceId,
      participantId: car.participantId,
      lane: car.lane,
      powerUp: kind,
    },
  });
}

/**
 * One step of every car. Every car moves before any lap is counted, so the finish order and the power-up draw see all
 * cars at the same instant, and no lane gains from being stepped first.
 */
function stepCars(race: Race, events: RaceEvent[]): void {
  const { settings, track } = race;
  const penaltyTicks = msToTicks(settings.deslotPenaltyMs);
  const crossed: Car[] = [];
  for (const car of race.cars) {
    const wasRacing = racing(car);
    const online = race.seats.get(car.participantId)?.online ?? false;
    const from = car.physics.s;
    const outcome = stepCar(car.physics, track, {
      level: wasRacing && online ? car.throttle : 0,
      difficulty: settings.difficulty,
      penaltyTicks,
      // A boost makes the car deslot-immune in curves (GDD §13).
      canDeslot: wasRacing && car.powerUps.boostTicks === 0,
    });
    if (!wasRacing) continue;
    tickEffects(car.powerUps);
    if (outcome.deslotted) {
      car.offCause = 'curve';
      events.push(deslotEvent(race, car, 'curve'));
    }
    car.status = car.physics.off ? 'off' : 'run';
    if (outcome.returned) car.offCause = null;
    resolveBanana(race, car, from, outcome.deslotted, penaltyTicks, events);
    if (outcome.lapsCrossed > 0) crossed.push(car);
  }
  const drawing: Car[] = [];
  for (const car of crossed) {
    const lap = lapsDone(race, car);
    const lapTicks = race.tick - car.lapStartTick;
    car.lapStartTick = race.tick;
    car.bestLapTicks = car.bestLapTicks === null ? lapTicks : Math.min(car.bestLapTicks, lapTicks);
    events.push({
      type: SUPERAUTORAMA_EVENTS.lapCompleted,
      payload: {
        raceId: race.raceId,
        participantId: car.participantId,
        lane: car.lane,
        lap,
        lapMs: ticksToMs(lapTicks),
      },
    });
    if (lap >= settings.laps) {
      car.finishTick = race.tick;
      car.status = 'fin';
      clearPowerUps(car.powerUps);
      if (settings.finish === 'grace' && race.graceEndTick === null) {
        race.graceEndTick = race.tick + msToTicks(settings.graceMs);
      }
    } else {
      drawing.push(car);
    }
  }
  // Places are taken once every lap of the step is counted, so cars that crossed together are ranked together.
  const places = new Map(drawing.map((car) => [car, placeOf(race, car)]));
  for (const car of drawing) award(race, car, places.get(car) ?? 'leader', events);
}

/**
 * The phone's power-up button (GDD §13): spends what the car holds. Only with power-ups on, while racing, from a car
 * on the track. A banana needs a car ahead still racing; without one the car keeps it.
 */
export function usePowerUp(race: Race, participantId: string): RaceEvent | RaceRefusal {
  if (!race.settings.powerUps) return { refused: 'power-ups are off' };
  if (race.phase !== 'racing') return { refused: `power-up in ${race.phase}` };
  const car = race.cars.find((candidate) => candidate.participantId === participantId);
  if (!car || car.left || !race.seats.has(participantId)) return { refused: 'no car in this race' };
  if (car.status !== 'run') return { refused: `power-up while ${car.status}` };
  const kind = car.powerUps.held;
  if (kind === null) return { refused: 'no power-up held' };
  let targetLane: number | null = null;
  if (kind === 'banana') {
    const target = bananaTarget(race, car);
    if (!target) return { refused: 'no car ahead' };
    race.bananas.push({ lane: target.lane, s: bananaLandingS(target.physics.s) });
    targetLane = target.lane;
  } else {
    activate(car.powerUps, kind);
  }
  car.powerUps.held = null;
  return {
    type: SUPERAUTORAMA_EVENTS.powerUpUsed,
    payload: {
      raceId: race.raceId,
      participantId: car.participantId,
      lane: car.lane,
      powerUp: kind,
      targetLane,
    },
  };
}

/**
 * Whether a car still holds the race open: not finished, its player still in the room and online, or disconnected
 * for less than `DISCONNECT_GRACE_TICKS`.
 */
function holdsRaceOpen(race: Race, car: Car): boolean {
  if (car.status === 'fin' || car.left) return false;
  const seat = race.seats.get(car.participantId);
  if (!seat) return false;
  if (seat.online || seat.offlineSinceTick === null) return true;
  return race.tick - seat.offlineSinceTick < DISCONNECT_GRACE_TICKS;
}

/** The end rule (GDD §3), for every rule: cars that no longer hold the race open never keep it going. */
function raceOver(race: Race): boolean {
  const holding = race.cars.filter((car) => holdsRaceOpen(race, car));
  if (holding.length === 0) return true;
  switch (race.settings.finish) {
    case 'first':
      return race.cars.some((car) => car.status === 'fin');
    case 'grace':
      return race.graceEndTick !== null && race.tick >= race.graceEndTick;
    case 'all':
      return false;
  }
}

function mergeBestLaps(race: Race): void {
  for (const car of race.cars) {
    if (car.bestLapTicks === null) continue;
    const id = car.left ? null : car.participantId;
    const entry = id === null ? undefined : race.bestLaps.find((row) => row.participantId === id);
    if (!entry) {
      race.bestLaps.push({
        participantId: id,
        nickname: car.nickname,
        lane: car.lane,
        lapTicks: car.bestLapTicks,
      });
    } else if (car.bestLapTicks < entry.lapTicks) {
      entry.lapTicks = car.bestLapTicks;
      entry.lane = car.lane;
      entry.nickname = car.nickname;
    }
  }
  race.bestLaps.sort((a, b) => a.lapTicks - b.lapTicks);
}

function finishRace(race: Race): RaceEvent {
  const goTick = race.goTick ?? race.tick;
  race.phase = 'results';
  race.resultsEndTick = race.tick + RESULTS_TICKS;
  race.graceEndTick = null;
  race.bananas = [];
  const positions = positionsOf(race);
  race.results = ranking(race).map((car) => {
    if (car.status !== 'fin') car.status = 'dnf';
    car.physics.warn = false;
    clearPowerUps(car.powerUps);
    return {
      participantId: car.participantId,
      nickname: car.nickname,
      lane: car.lane,
      position: positions.get(car) ?? race.cars.length,
      raceTicks: car.finishTick === null ? null : car.finishTick - goTick,
      bestLapTicks: car.bestLapTicks,
    };
  });
  mergeBestLaps(race);
  race.heldLanes.clear();
  promoteWaiting(race);
  return {
    type: SUPERAUTORAMA_EVENTS.raceFinished,
    payload: {
      raceId: race.raceId,
      results: race.results.map((row) => ({
        participantId: isPresent(race, row.participantId) ? row.participantId : '',
        lane: row.lane,
        position: row.position,
        raceMs: row.raceTicks === null ? null : ticksToMs(row.raceTicks),
        bestLapMs: row.bestLapTicks === null ? null : ticksToMs(row.bestLapTicks),
      })),
    },
  };
}

/** One 60 Hz step outside the lobby. Returns the events of the step, in order. */
export function stepRace(race: Race): RaceEvent[] {
  if (race.phase === 'lobby') return [];
  race.tick += 1;
  const events: RaceEvent[] = [];
  switch (race.phase) {
    case 'countdown':
      if (race.tick >= (race.goTick ?? race.tick)) race.phase = 'racing';
      break;
    case 'racing':
      stepCars(race, events);
      if (raceOver(race)) events.push(finishRace(race));
      break;
    case 'results':
      // Finished cars roll to a stop under the results.
      stepCars(race, events);
      if (race.tick >= (race.resultsEndTick ?? race.tick)) backToLobby(race);
      break;
  }
  return events;
}

/** Whether the participant is in the room as far as the race knows (a seat or the waiting list). */
export function isPresent(race: Race, participantId: string): boolean {
  return (
    race.seats.has(participantId) ||
    race.waiting.some((entry) => entry.participantId === participantId)
  );
}

/** Every participant the race knows, seated first by lane, then waiting in order. */
export function presentParticipants(race: Race): string[] {
  return [
    ...[...race.seats.values()].sort((a, b) => a.lane - b.lane).map((seat) => seat.participantId),
    ...race.waiting.map((entry) => entry.participantId),
  ];
}

/** The public state every screen draws from. Whoever left appears only as an anonymous car or time (ADR-0012). */
export function publicStateOf(race: Race): SuperautoramaPublicState {
  const positions = positionsOf(race);
  return {
    phase: race.phase,
    raceId: race.raceId,
    tick: race.tick,
    goTick: race.goTick,
    graceEndTick: race.graceEndTick,
    resultsEndTick: race.resultsEndTick,
    laps: race.settings.laps,
    seats: [...race.seats.values()]
      .sort((a, b) => a.lane - b.lane)
      .map((seat) => ({
        participantId: seat.participantId,
        nickname: seat.nickname,
        lane: seat.lane,
        online: seat.online,
      })),
    waiting: race.waiting.map((entry) => ({
      participantId: entry.participantId,
      nickname: entry.nickname,
    })),
    cars: race.cars.map((car) => ({
      lane: car.lane,
      participantId: isPresent(race, car.participantId) ? car.participantId : '',
      s: Math.round(car.physics.s * WIRE_SCALE),
      v: Math.round(car.physics.v),
      lap: lapsDone(race, car),
      position: positions.get(car) ?? race.cars.length,
      status: car.status,
      warn: car.physics.warn,
      penaltyTicks: car.physics.off ? car.physics.penaltyTicks : 0,
      throttle: car.status === 'run' || car.status === 'off' ? car.throttle : 0,
      powerUp: car.powerUps.held,
      shieldTicks: car.powerUps.shieldTicks,
      boostTicks: car.powerUps.boostTicks,
    })),
    bananas: race.bananas.map((banana) => ({
      lane: banana.lane,
      s: Math.round(banana.s * WIRE_SCALE),
    })),
    results:
      race.phase === 'results' && race.results
        ? race.results.map((row) => ({
            participantId: isPresent(race, row.participantId) ? row.participantId : '',
            nickname: row.nickname,
            lane: row.lane,
            position: row.position,
            raceMs: row.raceTicks === null ? null : ticksToMs(row.raceTicks),
            bestLapMs: row.bestLapTicks === null ? null : ticksToMs(row.bestLapTicks),
          }))
        : null,
    bestLaps: race.bestLaps.map((entry) => ({
      participantId: entry.participantId ?? '',
      nickname: entry.nickname,
      lane: entry.lane,
      lapMs: ticksToMs(entry.lapTicks),
    })),
  };
}

/** The private state of one phone, enough to resume after a reload; `null` for someone the race does not know. */
export function privateStateOf(
  race: Race,
  participantId: string,
): SuperautoramaPrivateState | null {
  if (!isPresent(race, participantId)) return null;
  const seat = race.seats.get(participantId);
  const waitingIndex = race.waiting.findIndex((entry) => entry.participantId === participantId);
  const car = race.cars.find((candidate) => candidate.participantId === participantId);
  const position = car ? (positionsOf(race).get(car) ?? null) : null;
  const result =
    race.phase === 'results'
      ? race.results?.find((row) => row.participantId === participantId)
      : undefined;
  return {
    phase: race.phase,
    raceId: race.raceId,
    lane: seat ? seat.lane : null,
    waitingPosition: waitingIndex >= 0 ? waitingIndex + 1 : null,
    inRace: car !== undefined,
    lap: car ? lapsDone(race, car) : 0,
    laps: race.settings.laps,
    position,
    status: car ? car.status : null,
    penaltyTicks: car?.physics.off ? car.physics.penaltyTicks : 0,
    offCause: car?.physics.off ? car.offCause : null,
    powerUp: car?.powerUps.held ?? null,
    shieldTicks: car?.powerUps.shieldTicks ?? 0,
    boostTicks: car?.powerUps.boostTicks ?? 0,
    result: result
      ? {
          position: result.position,
          raceMs: result.raceTicks === null ? null : ticksToMs(result.raceTicks),
          bestLapMs: result.bestLapTicks === null ? null : ticksToMs(result.bestLapTicks),
        }
      : null,
  };
}
