// @vitest-environment happy-dom
import type { ExperienceUiContext, ExperienceUiSnapshot } from '@vuoo/experience-sdk/client';
import type { ExperienceEvent } from '@vuoo/experience-sdk';
import { createTestTranslator } from '@vuoo/experience-sdk/testing';
import type { Locale } from '@vuoo/i18n';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { catalogs } from '../catalogs.js';
import {
  BANDEJA_COMMANDS,
  BANDEJA_EVENTS,
  type BandejaPrivateState,
  type BandejaPublicState,
} from '../contracts.js';
import { BAR_MIN, heightForLevel } from '../rules/physics.js';
import { mountBandejaController } from './controller-view.js';

type Context = ExperienceUiContext<BandejaPublicState, BandejaPrivateState>;

const ANA = { participantId: 'p-ana', nickname: 'Ana', online: true, ready: false };
const BIA = { participantId: 'p-bia', nickname: 'Bia', online: true, ready: false };

function publicState(overrides: Partial<BandejaPublicState> = {}): BandejaPublicState {
  return {
    phase: 'lobby',
    matchId: 0,
    tick: 0,
    phaseEndTick: null,
    remainingMs: 90_000,
    panel: 'zigzag',
    seats: { left: ANA, right: BIA },
    bar: { left: BAR_MIN, right: BAR_MIN, atLimit: false },
    ball: null,
    lowerBar: false,
    lostCause: null,
    lostHole: null,
    target: 0,
    score: 0,
    elapsedTicks: 0,
    targetsTotal: 5,
    result: null,
    leaderboard: [],
    ...overrides,
  };
}

function privateState(overrides: Partial<BandejaPrivateState> = {}): BandejaPrivateState {
  return { side: 'left', phase: 'lobby', matchId: 0, ready: false, ...overrides };
}

const PLAYING = {
  pub: publicState({ phase: 'playing', matchId: 1, tick: 600, score: 2 }),
  priv: privateState({ phase: 'playing', matchId: 1 }),
};

function harness(
  priv: BandejaPrivateState | null,
  pub: BandejaPublicState | null = publicState(),
  options: { locale?: Locale; isHost?: boolean } = {},
) {
  let snapshot: ExperienceUiSnapshot<BandejaPublicState, BandejaPrivateState> = {
    instanceStatus: 'RUNNING',
    connection: 'connected',
    participants: [],
    publicState: pub,
    privateState: priv,
  };
  const listeners = new Set<() => void>();
  const eventListeners = new Set<(event: ExperienceEvent) => void>();
  const sendCommand = vi.fn<Context['sendCommand']>(() => Promise.resolve({ ok: true }));
  const locale = options.locale ?? 'en-GB';
  const context: Context = {
    role: 'controller',
    experienceKey: 'vuoo.bandeja',
    locale,
    t: createTestTranslator(locale, catalogs),
    configuration: {},
    viewer: { participantId: ANA.participantId, isHost: options.isHost ?? false },
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    onEvent: (listener) => {
      eventListeners.add(listener);
      return () => {
        eventListeners.delete(listener);
      };
    },
    sendCommand,
  };
  return {
    context,
    sendCommand,
    listeners,
    eventListeners,
    update(
      nextPriv: BandejaPrivateState | null,
      nextPub: BandejaPublicState | null,
      connection: 'connected' | 'reconnecting' = 'connected',
    ) {
      snapshot = { ...snapshot, connection, privateState: nextPriv, publicState: nextPub };
      listeners.forEach((listener) => {
        listener();
      });
    },
    emit(type: string, payload: unknown) {
      eventListeners.forEach((listener) => {
        listener({ type, eventId: 'e-1', payload });
      });
    },
  };
}

const q = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const root = () => q('bandeja-controller');
const visible = (node: HTMLElement | null) => node !== null && node.closest('[hidden]') === null;
const message = () => q('bandeja-message')?.textContent ?? '';
const overlay = () => q('bandeja-overlay');
const visibleText = (node: Element | null): string =>
  node === null || (node instanceof HTMLElement && node.hidden)
    ? ''
    : node.children.length === 0
      ? node.textContent
      : [...node.children].map(visibleText).join(' ');

function pointer(target: HTMLElement, type: string, pointerId = 1, clientY = 0) {
  target.dispatchEvent(
    new PointerEvent(type, { pointerId, clientY, bubbles: true, cancelable: true }),
  );
}

/** The slider, with its rail (the thumb's travel) 1000 px tall from y 0. */
function sliderOf(): HTMLElement {
  const slider = q('bandeja-slider');
  const rail = q('bandeja-rail');
  if (!slider || !rail) throw new Error('no slider');
  rail.getBoundingClientRect = () =>
    ({ top: 0, bottom: 1000, height: 1000, left: 0, right: 100, width: 100 }) as DOMRect;
  return slider;
}

const levelsSent = (sendCommand: ReturnType<typeof harness>['sendCommand']) =>
  sendCommand.mock.calls
    .filter(([type]) => type === BANDEJA_COMMANDS.endSet)
    .map(([, payload]) => (payload as { level: number }).level);

describe('bandeja phone screen', () => {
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

  it('paints the phone in the side colour and says which end the player holds', () => {
    mountBandejaController(document.body, harness(privateState({ side: 'right' })).context);
    expect(root()?.textContent).toContain('You hold the right end');
    expect(root()?.style.getPropertyValue('--bdj-bg')).toBe('#8B5CF6');
    expect(root()?.querySelector('svg[data-side="right"]')).not.toBeNull();
  });

  it('shows the waiting screens before the seat and without a partner', () => {
    const game = harness(null, null);
    mountBandejaController(document.body, game.context);
    expect(root()?.dataset.screen).toBe('connecting');
    expect(message()).toContain('Connecting…');

    game.update(privateState({ side: null }), publicState());
    expect(message()).toContain('Both ends of the bar are taken');

    game.update(privateState(), publicState({ seats: { left: ANA, right: null } }));
    expect(root()?.dataset.screen).toBe('alone');
    expect(message()).toContain('Waiting for your partner');
    expect(visible(q('bandeja-ready'))).toBe(false);
    expect(visible(q('bandeja-slider'))).toBe(false);
  });

  it('tells the host without a seat that the match is run from the room settings', () => {
    mountBandejaController(document.body, harness(null, publicState(), { isHost: true }).context);
    expect(root()?.dataset.screen).toBe('host');
    expect(message()).toContain('You are hosting');
  });

  it('toggles Ready with one command per tap and shows the partner', async () => {
    const game = harness(
      privateState(),
      publicState({ seats: { left: ANA, right: { ...BIA, ready: true } } }),
    );
    mountBandejaController(document.body, game.context);
    const ready = q('bandeja-ready') as HTMLButtonElement;
    expect(visible(ready)).toBe(true);
    expect(ready.dataset.ready).toBe('false');
    expect(ready.getAttribute('aria-pressed')).toBe('false');
    expect(ready.querySelector('.bdj-label')?.textContent).toBe('Ready!');
    expect(message()).toContain('Bia is ready');

    ready.click();
    ready.click();
    expect(game.sendCommand).toHaveBeenCalledTimes(1);
    expect(game.sendCommand).toHaveBeenCalledWith(BANDEJA_COMMANDS.readySet, { ready: true });
    expect(ready.disabled).toBe(true);
    await vi.runAllTimersAsync();
    expect(ready.disabled).toBe(false);

    game.update(privateState({ ready: true }), publicState({ seats: { left: ANA, right: BIA } }));
    // Green with a check; the stylesheet swaps the label for "Not yet" under a mouse or keyboard focus.
    expect(ready.dataset.ready).toBe('true');
    expect(ready.getAttribute('aria-pressed')).toBe('true');
    expect(ready.querySelector('.bdj-check svg')).not.toBeNull();
    expect(ready.querySelector('.bdj-label')?.textContent).toBe('Ready!');
    expect(ready.querySelector('.bdj-undo')?.textContent).toBe('Not yet');
    expect(message()).toContain('Waiting for Bia to press Ready');
    ready.click();
    expect(game.sendCommand).toHaveBeenLastCalledWith(BANDEJA_COMMANDS.readySet, { ready: false });

    // Both ready: only the host starts the match.
    game.update(
      privateState({ ready: true }),
      publicState({ seats: { left: { ...ANA, ready: true }, right: { ...BIA, ready: true } } }),
    );
    expect(ready.querySelector('.bdj-label')?.textContent).toBe('Waiting for the host');

    game.update(
      privateState(),
      publicState({ seats: { left: ANA, right: { ...BIA, online: false } } }),
    );
    expect(message()).toContain('Bia is offline');
  });

  it('counts down over the whole phone with the slider already live under it', () => {
    const game = harness(
      privateState({ phase: 'countdown', matchId: 1 }),
      publicState({ phase: 'countdown', matchId: 1, tick: 10, phaseEndTick: 130 }),
    );
    mountBandejaController(document.body, game.context);
    expect(visible(overlay())).toBe(true);
    expect(overlay()?.dataset.kind).toBe('countdown');
    expect(visibleText(overlay())).toContain('Get ready');
    expect(visibleText(overlay())).toContain('2');
    expect(visible(q('bandeja-message'))).toBe(false);
    expect(visible(q('bandeja-slider'))).toBe(true);
    // The server starts every match from level 0: nothing to send until the thumb moves.
    expect(levelsSent(game.sendCommand)).toEqual([]);
  });

  it('sends the level the thumb asks for, coalesced, and keeps it where it is released', () => {
    const game = harness(PLAYING.priv, PLAYING.pub);
    mountBandejaController(document.body, game.context);
    expect(visible(q('bandeja-message'))).toBe(false);
    expect(q('bandeja-score')?.textContent).toBe('Points 2/5');
    const slider = sliderOf();
    vi.advanceTimersByTime(200);

    pointer(slider, 'pointerdown', 1, 750);
    expect(slider.dataset.level).toBe('250');
    pointer(slider, 'pointermove', 1, 700);
    pointer(slider, 'pointermove', 1, 400);
    vi.advanceTimersByTime(200);
    pointer(slider, 'pointerup', 1, 400);
    pointer(slider, 'pointermove', 1, 900);
    expect(slider.dataset.level).toBe('600');
    vi.advanceTimersByTime(200);
    expect(levelsSent(game.sendCommand)).toEqual([250, 600]);
    const seqs = game.sendCommand.mock.calls.map(([, payload]) => (payload as { seq: number }).seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
  });

  it('marks where the end really is and when the bar is at the tilt limit', () => {
    const game = harness(PLAYING.priv, PLAYING.pub);
    mountBandejaController(document.body, game.context);
    const marker = q('bandeja-end-marker');
    expect(marker?.style.bottom).toBe('0%');
    game.update(PLAYING.priv, {
      ...PLAYING.pub,
      bar: { left: heightForLevel(500), right: BAR_MIN, atLimit: true },
    });
    expect(marker?.style.bottom).toBe('50%');
    expect(sliderOf().dataset.limit).toBe('true');
  });

  it('asks to lower the bar while a lost ball waits, saying it fell into a trap or off the end', () => {
    const game = harness(PLAYING.priv, {
      ...PLAYING.pub,
      lowerBar: true,
      lostCause: 'hole',
      lostHole: 3,
    });
    mountBandejaController(document.body, game.context);
    const banner = () => root()?.querySelector<HTMLElement>('.bdj-banner') ?? null;
    expect(banner()?.textContent).toBe('Not the target! Lower the bar');
    expect(visible(banner())).toBe(true);
    game.update(PLAYING.priv, {
      ...PLAYING.pub,
      lowerBar: true,
      lostCause: 'side',
      lostHole: null,
    });
    expect(banner()?.textContent).toBe('The ball fell off the end! Lower the bar');
    game.update(PLAYING.priv, { ...PLAYING.pub, lowerBar: true, lostCause: 'bomb', lostHole: 0 });
    expect(banner()?.textContent).toBe('Boom! A bomb! Lower the bar');
    game.update(PLAYING.priv, { ...PLAYING.pub, lowerBar: true, lostCause: 'mover', lostHole: 0 });
    expect(banner()?.textContent).toBe('The moving hole got it! Lower the bar');
    game.update(PLAYING.priv, PLAYING.pub);
    expect(visible(banner())).toBe(false);
  });

  it('a phone reloaded mid-match starts the thumb where its end is, and a new match from the bottom', () => {
    const at = heightForLevel(400);
    const pub = { ...PLAYING.pub, bar: { left: at, right: at, atLimit: false } };
    const game = harness(PLAYING.priv, pub);
    mountBandejaController(document.body, game.context);
    const slider = sliderOf();
    expect(slider.dataset.level).toBe('400');
    expect(levelsSent(game.sendCommand)).toEqual([400]);

    game.update(
      privateState({ phase: 'results', matchId: 1 }),
      publicState({ phase: 'results', matchId: 1 }),
    );
    expect(visible(slider)).toBe(false);
    game.update(
      privateState({ phase: 'countdown', matchId: 2 }),
      publicState({ phase: 'countdown', matchId: 2, bar: { left: at, right: at, atLimit: false } }),
    );
    expect(slider.dataset.level).toBe('0');
  });

  it('waits for a partner who dropped, then counts down to resume', () => {
    const game = harness(privateState({ phase: 'paused', matchId: 1 }), {
      ...PLAYING.pub,
      phase: 'paused',
      seats: { left: ANA, right: { ...BIA, online: false } },
    });
    mountBandejaController(document.body, game.context);
    expect(visible(overlay())).toBe(true);
    expect(overlay()?.dataset.kind).toBe('waiting');
    expect(overlay()?.querySelector<SVGElement>('svg.bdj-clock')?.style.display).toBe('');
    expect(visibleText(overlay())).toContain('Waiting for your partner');
    expect(visibleText(overlay())).toContain('The match continues when your partner is back.');
    expect(visible(q('bandeja-slider'))).toBe(true);
    game.update(privateState({ phase: 'paused', matchId: 1 }), {
      ...PLAYING.pub,
      phase: 'paused',
      tick: 700,
      phaseEndTick: 820,
    });
    expect(overlay()?.dataset.kind).toBe('countdown');
    expect(overlay()?.querySelector<SVGElement>('svg.bdj-clock')?.style.display).toBe('none');
    expect(visibleText(overlay())).toContain('Get ready');
    expect(visibleText(overlay())).toContain('2');
    expect(visibleText(overlay())).not.toContain('partner');

    game.update(PLAYING.priv, PLAYING.pub);
    expect(visible(overlay())).toBe(false);
  });

  it('shows the result: completed with the time left, or time up', () => {
    const result = {
      matchId: 1,
      score: 5,
      targetsScored: 5,
      bombs: 0,
      targetsTotal: 5,
      completed: true,
      remainingMs: 31_200,
      lastScoreMs: 58_800,
    };
    const game = harness(
      privateState({ phase: 'results', matchId: 1 }),
      publicState({ phase: 'results', matchId: 1, score: 5, result }),
    );
    mountBandejaController(document.body, game.context);
    expect(message()).toContain('Panel complete!');
    expect(message()).toContain('5 of 5 targets');
    expect(message()).toContain('0:32 left on the clock');

    game.update(
      privateState({ phase: 'results', matchId: 1 }),
      publicState({
        phase: 'results',
        matchId: 1,
        result: { ...result, score: 1, targetsScored: 1, completed: false, remainingMs: null },
      }),
    );
    expect(message()).toContain("Time's up");
    expect(message()).toContain('1 of 5 target');
    expect(message()).not.toContain('left on the clock');
  });

  it('speaks pt-BR', () => {
    mountBandejaController(
      document.body,
      harness(privateState(), publicState(), { locale: 'pt-BR' }).context,
    );
    const pt = catalogs['pt-BR'];
    expect(root()?.textContent).toContain(pt['bandeja.controller.youAre.left']);
    expect(q('bandeja-ready')?.querySelector('.bdj-label')?.textContent).toBe(
      pt['bandeja.controller.ready'],
    );
    expect(pt['bandeja.controller.ready']).not.toBe(catalogs['en-GB']['bandeja.controller.ready']);
  });

  it('vibrates on a scored target and on a lost ball', () => {
    const game = harness(PLAYING.priv, PLAYING.pub);
    mountBandejaController(document.body, game.context);
    game.emit(BANDEJA_EVENTS.targetScored, {});
    game.emit(BANDEJA_EVENTS.ballLost, {});
    expect(vibrate.mock.calls).toEqual([[[60]], [[90, 40, 140]]]);
  });

  it('shows a reconnecting note', () => {
    const game = harness(PLAYING.priv, PLAYING.pub);
    mountBandejaController(document.body, game.context);
    const note = () => root()?.querySelector<HTMLElement>('.bdj-note') ?? null;
    expect(visible(note())).toBe(false);
    game.update(PLAYING.priv, PLAYING.pub, 'reconnecting');
    expect(note()?.textContent).toBe('Reconnecting…');
    expect(visible(note())).toBe(true);
  });

  it('unmounts everything it created and stops listening', () => {
    const game = harness(PLAYING.priv, PLAYING.pub);
    const unmount = mountBandejaController(document.body, game.context);
    unmount();
    expect(document.body.children).toHaveLength(0);
    expect(game.listeners.size).toBe(0);
    expect(game.eventListeners.size).toBe(0);
    const sent = game.sendCommand.mock.calls.length;
    vi.advanceTimersByTime(1000);
    expect(game.sendCommand.mock.calls.length).toBe(sent);
  });
});
