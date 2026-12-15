// @vitest-environment happy-dom
import type { ExperienceUiContext, ExperienceUiSnapshot } from '@vuoo/experience-sdk/client';
import { createTestTranslator } from '@vuoo/experience-sdk/testing';
import type { Locale } from '@vuoo/i18n';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { catalogs } from '../catalogs.js';
import type { SuperautoramaPrivateState, SuperautoramaPublicState } from '../contracts.js';
import { mountSuperautoramaController } from './controller-view.js';

type Context = ExperienceUiContext<SuperautoramaPublicState, SuperautoramaPrivateState>;

const ME = { participantId: 'p-ana', nickname: 'Ana' };

function publicState(overrides: Partial<SuperautoramaPublicState> = {}): SuperautoramaPublicState {
  return {
    phase: 'lobby',
    raceId: 1,
    tick: 0,
    goTick: null,
    graceEndTick: null,
    resultsEndTick: null,
    laps: 3,
    seats: [{ participantId: ME.participantId, nickname: ME.nickname, lane: 1, online: true }],
    waiting: [],
    cars: [],
    bananas: [],
    results: null,
    bestLaps: [],
    cup: null,
    ...overrides,
  };
}

function privateState(
  overrides: Partial<SuperautoramaPrivateState> = {},
): SuperautoramaPrivateState {
  return {
    phase: 'lobby',
    raceId: 1,
    lane: 1,
    waitingPosition: null,
    inRace: false,
    lap: 0,
    laps: 3,
    position: null,
    status: null,
    penaltyTicks: 0,
    offCause: null,
    outLap: null,
    powerUp: null,
    shieldTicks: 0,
    boostTicks: 0,
    result: null,
    cup: null,
    ...overrides,
  };
}

const RACING = {
  pub: publicState({ phase: 'racing', goTick: 180, tick: 400 }),
  priv: privateState({ phase: 'racing', inRace: true, status: 'run', lap: 1, position: 2 }),
};

function harness(
  priv: SuperautoramaPrivateState | null,
  pub: SuperautoramaPublicState = publicState(),
  options: { locale?: Locale; configuration?: unknown; isHost?: boolean; seat?: boolean } = {},
) {
  let snapshot: ExperienceUiSnapshot<SuperautoramaPublicState, SuperautoramaPrivateState> = {
    instanceStatus: 'RUNNING',
    connection: 'connected',
    participants: [
      { participantId: ME.participantId, nickname: ME.nickname, presence: 'CONNECTED' },
    ],
    publicState: pub,
    privateState: priv,
  };
  const listeners = new Set<() => void>();
  const sendCommand = vi.fn<Context['sendCommand']>(() => Promise.resolve({ ok: true }));
  const locale = options.locale ?? 'en-GB';
  const seat = options.seat ?? true;
  const context: Context = {
    role: 'controller',
    experienceKey: 'vuoo.superautorama',
    locale,
    t: createTestTranslator(locale, catalogs),
    configuration: options.configuration ?? {},
    ...(seat ? { me: ME } : {}),
    viewer: { participantId: seat ? ME.participantId : null, isHost: options.isHost ?? false },
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    onEvent: () => () => undefined,
    sendCommand,
  };
  return {
    context,
    sendCommand,
    update(nextPriv: SuperautoramaPrivateState | null, nextPub: SuperautoramaPublicState = pub) {
      snapshot = { ...snapshot, privateState: nextPriv, publicState: nextPub };
      listeners.forEach((listener) => {
        listener();
      });
    },
  };
}

const q = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const root = () => q('superautorama-controller');
const visible = (node: HTMLElement | null) => node !== null && node.closest('[hidden]') === null;
const text = () => root()?.textContent ?? '';

function pointer(target: HTMLElement, type: string, pointerId = 1, clientY = 0) {
  const event = new PointerEvent(type, { pointerId, clientY, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
}

describe('phone screen', () => {
  let vibrate: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.useFakeTimers();
    vibrate = vi.fn(() => true);
    Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it('lobby with a lane: the car colour as background and "You are <colour>"', () => {
    mountSuperautoramaController(document.body, harness(privateState()).context);
    expect(root()?.dataset.screen).toBe('lobby');
    expect(q('superautorama-phase')?.dataset.phase).toBe('lobby');
    expect(root()?.style.getPropertyValue('--sa-bg')).toBe('#0072B2');
    expect(text()).toContain('You are Blue');
    expect(visible(q('superautorama-trigger'))).toBe(false);
  });

  it('lobby with the track full: the place in line', () => {
    mountSuperautoramaController(
      document.body,
      harness(privateState({ lane: null, waitingPosition: 2 })).context,
    );
    expect(root()?.dataset.screen).toBe('full');
    expect(text()).toContain('Track full');
    expect(text()).toContain('You are number 2 in line');
  });

  it('a lane taken during a race waits for the next one', () => {
    mountSuperautoramaController(
      document.body,
      harness(privateState({ phase: 'racing', inRace: false }), RACING.pub).context,
    );
    expect(root()?.dataset.screen).toBe('nextRace');
    expect(visible(q('superautorama-trigger'))).toBe(false);
  });

  it('countdown: the lights, mirrored, and a live trigger', () => {
    const game = harness(
      privateState({ phase: 'countdown', inRace: true, status: 'run' }),
      publicState({ phase: 'countdown', goTick: 180, tick: 70 }),
    );
    mountSuperautoramaController(document.body, game.context);
    expect(q('superautorama-phase')?.dataset.phase).toBe('countdown');
    const bulbs = [...document.querySelectorAll<HTMLElement>('.sa-lights i')];
    expect(bulbs.map((bulb) => bulb.dataset.on)).toEqual(['red', 'red', 'off']);
    const trigger = q('superautorama-trigger');
    expect(visible(trigger)).toBe(true);
    if (trigger) pointer(trigger, 'pointerdown');
    expect(game.sendCommand).toHaveBeenCalledWith(
      'superautorama.throttle.set',
      expect.objectContaining({ level: 32 }),
    );
  });

  it('racing (hold): full throttle while held, none on release, and lap and position', () => {
    const game = harness(RACING.priv, RACING.pub);
    mountSuperautoramaController(document.body, game.context);
    expect(root()?.dataset.screen).toBe('racing');
    expect(text()).toContain('Lap 2/3');
    expect(text()).toContain('Position 2');
    expect(q('superautorama-slider')).toBeNull();
    const trigger = q('superautorama-trigger');
    if (!trigger) throw new Error('no trigger');
    pointer(trigger, 'pointerdown');
    expect(trigger.dataset.down).toBe('true');
    vi.advanceTimersByTime(200);
    pointer(trigger, 'pointerup');
    expect(trigger.dataset.down).toBe('false');
    vi.advanceTimersByTime(200);
    const levels = game.sendCommand.mock.calls.map(
      ([, payload]) => (payload as { level: number }).level,
    );
    expect(levels).toEqual([32, 0]);
  });

  it('releases the throttle when the pointer capture is lost or cancelled', () => {
    const game = harness(RACING.priv, RACING.pub);
    mountSuperautoramaController(document.body, game.context);
    const trigger = q('superautorama-trigger');
    if (!trigger) throw new Error('no trigger');
    pointer(trigger, 'pointerdown', 7);
    vi.advanceTimersByTime(200);
    pointer(trigger, 'lostpointercapture', 7);
    expect(trigger.dataset.down).toBe('false');
    pointer(trigger, 'pointerdown', 8);
    vi.advanceTimersByTime(200);
    pointer(trigger, 'pointercancel', 8);
    expect(trigger.dataset.down).toBe('false');
  });

  it('racing (analog): a 32-step slider that springs back to 0', () => {
    const game = harness(RACING.priv, RACING.pub, { configuration: { throttleMode: 'analog' } });
    mountSuperautoramaController(document.body, game.context);
    expect(q('superautorama-trigger')).toBeNull();
    const slider = q('superautorama-slider');
    if (!slider) throw new Error('no slider');
    slider.getBoundingClientRect = () =>
      ({ top: 0, bottom: 800, height: 800, left: 0, right: 100, width: 100 }) as DOMRect;
    pointer(slider, 'pointerdown', 1, 500);
    expect(slider.dataset.level).toBe('12');
    vi.advanceTimersByTime(200);
    pointer(slider, 'pointermove', 1, 100);
    expect(slider.dataset.level).toBe('28');
    vi.advanceTimersByTime(200);
    pointer(slider, 'pointerup', 1, 100);
    expect(slider.dataset.level).toBe('0');
    vi.advanceTimersByTime(200);
    const levels = game.sendCommand.mock.calls.map(
      ([, payload]) => (payload as { level: number }).level,
    );
    expect(levels).toEqual([12, 28, 0]);
  });

  it('off the track: the penalty counts down and the phone vibrates on entry', () => {
    const game = harness(RACING.priv, RACING.pub);
    mountSuperautoramaController(document.body, game.context);
    game.update({ ...RACING.priv, status: 'off', penaltyTicks: 120 });
    expect(root()?.dataset.screen).toBe('off');
    expect(text()).toContain('Off the track!');
    expect(text()).toContain('Back on the track in 2 seconds');
    expect(vibrate).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1100);
    expect(text()).toContain('Back on the track in 1 second');
    // The next state is late: no "0 seconds", and the big number stays at 1 while still off.
    vi.advanceTimersByTime(1500);
    expect(text()).toContain('Back on the track…');
    expect(document.querySelector('.sa-big')?.textContent).toBe('1');
    // The trigger stays live: throttle during the penalty is stored by the server.
    expect(visible(q('superautorama-trigger'))).toBe(true);
  });

  it('shows a message over the live controls, and none in the way while racing', () => {
    const game = harness(
      privateState({ phase: 'countdown', inRace: true, status: 'run' }),
      publicState({ phase: 'countdown', goTick: 180, tick: 70 }),
    );
    mountSuperautoramaController(document.body, game.context);
    const message = q('superautorama-message');
    // The countdown and the penalty float over the trigger, so it keeps its size.
    expect(root()?.dataset.live).toBe('true');
    expect(visible(message)).toBe(true);
    game.update(RACING.priv, RACING.pub);
    expect(visible(message)).toBe(false);
    game.update({ ...RACING.priv, status: 'off', penaltyTicks: 120 });
    expect(root()?.dataset.live).toBe('true');
    expect(visible(message)).toBe(true);
    expect(visible(q('superautorama-trigger'))).toBe(true);
    game.update(RACING.priv, RACING.pub);
    expect(visible(message)).toBe(false);
    // Without a live throttle the message is the whole screen.
    game.update(privateState({ phase: 'results', inRace: true, status: 'fin' }), RACING.pub);
    expect(root()?.dataset.live).toBe('false');
    expect(visible(message)).toBe(true);
  });

  it('off the track (analog): the slider keeps its size and the level set for coming back', () => {
    const game = harness(RACING.priv, RACING.pub, {
      configuration: { throttleMode: 'analog', powerUps: true },
    });
    mountSuperautoramaController(document.body, game.context);
    const slider = q('superautorama-slider');
    if (!slider) throw new Error('no slider');
    slider.getBoundingClientRect = () =>
      ({ top: 0, bottom: 800, height: 800, left: 0, right: 100, width: 100 }) as DOMRect;
    const box = slider.parentElement;
    pointer(slider, 'pointerdown', 1, 100);
    game.update({ ...RACING.priv, status: 'off', penaltyTicks: 120 });
    // Dimmed only, under the penalty card; the power-up button stays in its place, disabled.
    expect(box?.dataset).toMatchObject({ dim: 'true', mode: 'analog' });
    expect(visible(slider)).toBe(true);
    expect(visible(q('superautorama-powerup'))).toBe(true);
    expect((q('superautorama-powerup') as HTMLButtonElement | null)?.disabled).toBe(true);
    // The player picks the level to come back with while the penalty runs, and keeps it on the track.
    vi.advanceTimersByTime(200);
    pointer(slider, 'pointermove', 1, 500);
    expect(slider.dataset.level).toBe('12');
    vi.advanceTimersByTime(200);
    game.update(RACING.priv);
    expect(box?.dataset.dim).toBe('false');
    expect(slider.dataset.level).toBe('12');
    expect(visible(q('superautorama-powerup'))).toBe(true);
    const levels = game.sendCommand.mock.calls.map(
      ([, payload]) => (payload as { level: number }).level,
    );
    expect(levels).toEqual([28, 12]);
  });

  describe('power-ups', () => {
    const POWER = { configuration: { powerUps: true } };
    const button = () => q('superautorama-powerup') as HTMLButtonElement | null;

    it('has no power-up button in a room without power-ups', () => {
      mountSuperautoramaController(document.body, harness(RACING.priv, RACING.pub).context);
      expect(visible(button())).toBe(false);
    });

    it('shows the power-up held and spends it with one tap', async () => {
      const game = harness({ ...RACING.priv, powerUp: 'boost' }, RACING.pub, POWER);
      mountSuperautoramaController(document.body, game.context);
      const power = button();
      if (!power) throw new Error('no power-up button');
      expect(visible(power)).toBe(true);
      expect(power.disabled).toBe(false);
      expect(power.textContent).toContain('Boost');
      expect(power.getAttribute('aria-label')).toBe('Use power-up: Boost');
      power.click();
      power.click();
      expect(game.sendCommand).toHaveBeenCalledTimes(1);
      expect(game.sendCommand).toHaveBeenCalledWith('superautorama.powerup.use', {});
      await vi.runAllTimersAsync();
      game.update({ ...RACING.priv, powerUp: null, boostTicks: 150 });
      expect(power.disabled).toBe(true);
      expect(power.textContent).toContain('Finish a lap to get a power-up');
      expect(text()).toContain('Boost: 3 seconds');
    });

    it('waits with a banana while nobody is ahead, and on the track only', () => {
      const game = harness({ ...RACING.priv, powerUp: 'banana', position: 1 }, RACING.pub, POWER);
      mountSuperautoramaController(document.body, game.context);
      expect(button()?.disabled).toBe(true);
      expect(button()?.textContent).toContain('No car ahead to throw it at');
      game.update({
        ...RACING.priv,
        powerUp: 'banana',
        position: 2,
        status: 'off',
        penaltyTicks: 60,
      });
      expect(button()?.disabled).toBe(true);
      game.update({ ...RACING.priv, powerUp: 'banana', position: 2 });
      expect(button()?.disabled).toBe(false);
    });

    it('says so when a banana put the car off the track', () => {
      const game = harness(RACING.priv, RACING.pub, POWER);
      mountSuperautoramaController(document.body, game.context);
      game.update({ ...RACING.priv, status: 'off', penaltyTicks: 120, offCause: 'banana' });
      expect(text()).toContain('Banana!');
      expect(text()).toContain('Tip: lift when a banana is on your lane');
    });

    it('says so when the car crashed into another at a flat crossing', () => {
      const game = harness(RACING.priv, RACING.pub);
      mountSuperautoramaController(document.body, game.context);
      game.update({ ...RACING.priv, status: 'off', penaltyTicks: 120, offCause: 'crash' });
      expect(text()).toContain('Crash!');
      expect(text()).toContain('Tip: at a flat crossing, two cars that meet both fly off');
      expect(text()).not.toContain('Banana!');
    });

    it('speaks pt-BR', () => {
      mountSuperautoramaController(
        document.body,
        harness({ ...RACING.priv, powerUp: 'shield', shieldTicks: 0 }, RACING.pub, {
          ...POWER,
          locale: 'pt-BR',
        }).context,
      );
      expect(button()?.textContent).toContain('Escudo');
      expect(button()?.textContent).toContain(
        catalogs['pt-BR']['superautorama.controller.powerUpHint.shield'],
      );
    });
  });

  it('does not vibrate when the phone reloads into a penalty', () => {
    mountSuperautoramaController(
      document.body,
      harness({ ...RACING.priv, status: 'off', penaltyTicks: 60 }, RACING.pub).context,
    );
    expect(root()?.dataset.screen).toBe('off');
    expect(vibrate).not.toHaveBeenCalled();
  });

  it('finished: position and race time, and the trigger is gone', () => {
    const game = harness(RACING.priv, RACING.pub);
    mountSuperautoramaController(document.body, game.context);
    const trigger = q('superautorama-trigger');
    if (trigger) pointer(trigger, 'pointerdown');
    game.update(
      privateState({
        phase: 'results',
        inRace: true,
        status: 'fin',
        position: 1,
        result: { position: 1, raceMs: 65_432, bestLapMs: 20_100, points: null },
      }),
      publicState({ phase: 'results' }),
    );
    expect(root()?.dataset.screen).toBe('finished');
    expect(text()).toContain('Position 1');
    expect(text()).toContain('Race time: 1:05.432');
    expect(text()).toContain('Best lap: 20.100 s');
    expect(visible(q('superautorama-trigger'))).toBe(false);
  });

  it('DNF: did not finish', () => {
    mountSuperautoramaController(
      document.body,
      harness(
        privateState({
          phase: 'results',
          inRace: true,
          status: 'dnf',
          result: { position: 3, raceMs: null, bestLapMs: null, points: null },
        }),
        publicState({ phase: 'results' }),
      ).context,
    );
    expect(root()?.dataset.screen).toBe('dnf');
    expect(text()).toContain('Did not finish');
  });

  it('elimination: out of the race, with the lap and the position, through to the results', () => {
    const game = harness(RACING.priv, RACING.pub, {
      configuration: { mode: 'elimination' },
    });
    mountSuperautoramaController(document.body, game.context);
    expect(visible(q('superautorama-trigger'))).toBe(true);
    game.update(
      privateState({ phase: 'racing', inRace: true, status: 'out', outLap: 2, position: 3 }),
      RACING.pub,
    );
    expect(root()?.dataset.screen).toBe('out');
    expect(text()).toContain('Eliminated!');
    expect(text()).toContain('Position 3');
    expect(text()).toContain('lap 2');
    expect(visible(q('superautorama-trigger'))).toBe(false);

    game.update(
      privateState({
        phase: 'results',
        inRace: true,
        status: 'out',
        outLap: 2,
        position: 3,
        result: { position: 3, raceMs: null, bestLapMs: 21_000, points: null },
      }),
      publicState({ phase: 'results' }),
    );
    expect(root()?.dataset.screen).toBe('out');
    expect(text()).toContain('Position 3');
    expect(text()).toContain('Best lap: 21.000 s');
  });

  it('cup: the round and the cup standing, the points of a round and the final standing', () => {
    const cup = { round: 1, rounds: 3, position: 2, points: 8 };
    const game = harness(privateState({ cup }), publicState());
    mountSuperautoramaController(document.body, game.context);
    expect(visible(q('superautorama-cup-line'))).toBe(true);
    expect(q('superautorama-cup-line')?.textContent).toBe('Round 2 of 3Cup: position 2, 8 points');
    expect(visible(q('superautorama-round-points'))).toBe(false);

    game.update(
      privateState({
        phase: 'results',
        inRace: true,
        status: 'fin',
        position: 1,
        result: { position: 1, raceMs: 61_000, bestLapMs: 20_000, points: 10 },
        cup: { ...cup, position: 1, points: 18 },
      }),
      publicState({ phase: 'results' }),
    );
    expect(q('superautorama-round-points')?.textContent).toBe('+10 points');
    expect(visible(q('superautorama-round-points'))).toBe(true);

    game.update(
      privateState({ phase: 'podium', cup: { ...cup, round: 2, position: 1, points: 1 } }),
      publicState({ phase: 'podium' }),
    );
    expect(root()?.dataset.screen).toBe('podium');
    expect(visible(q('superautorama-cup-line'))).toBe(false);
    expect(text()).toContain('Cup over!');
    expect(text()).toContain('You finished in position 1 with 1 point.');
  });

  it('a room without a cup shows no cup line', () => {
    mountSuperautoramaController(document.body, harness(RACING.priv, RACING.pub).context);
    expect(visible(q('superautorama-cup-line'))).toBe(false);
  });

  it('host without a seat: a note about the big screen and the room settings', () => {
    mountSuperautoramaController(
      document.body,
      harness(null, publicState(), { isHost: true, seat: false }).context,
    );
    expect(root()?.dataset.screen).toBe('host');
    expect(text()).toContain('You are the host');
  });

  it('renders in the room locale', () => {
    mountSuperautoramaController(
      document.body,
      harness(privateState(), publicState(), { locale: 'pt-BR' }).context,
    );
    const blue = catalogs['pt-BR']['superautorama.color.blue'];
    expect(text()).toContain(
      catalogs['pt-BR']['superautorama.controller.youAre'].replace('{color}', blue),
    );
  });

  it('unmounts cleanly, releasing a held throttle', () => {
    const game = harness(RACING.priv, RACING.pub);
    const unmount = mountSuperautoramaController(document.body, game.context);
    const trigger = q('superautorama-trigger');
    if (trigger) pointer(trigger, 'pointerdown');
    vi.advanceTimersByTime(200);
    unmount();
    expect(document.body.children).toHaveLength(0);
    const levels = game.sendCommand.mock.calls.map(
      ([, payload]) => (payload as { level: number }).level,
    );
    expect(levels).toEqual([32, 0]);
  });
});
