// Bandeja phone (GDD §4, §7): portrait, the background in the player's side colour, one large vertical slider for the
// player's end of the bar. The thumb is the height the player asks for and stays where it is released; a marker shows
// where the end really is (it chases the thumb at the bar's speed and stops at the tilt limit). The phone sends only
// that level and the Ready toggle, and shows what the server published; it decides nothing. Every text goes through
// `t()` and is set with `textContent`. Pointer handling follows Super Autorama: pointer capture, released on
// pointerup, pointercancel and lostpointercapture.
import type { ExperienceUiContext } from '@vuoo/experience-sdk/client';
import { formatNumber } from '@vuoo/i18n';

import {
  BANDEJA_COMMANDS,
  BANDEJA_EVENTS,
  LEVEL_MAX,
  type BandejaPrivateState,
  type BandejaPublicState,
} from '../contracts.js';
import { phoneViewOf, type PhoneView } from './controller-model.js';
import { el, formatClock, type Translate } from './dom.js';
import { createCheckIcon, createClockIcon } from './icons.js';
import { createInputSender, initialSeq } from './input-sender.js';
import { createSideIcon, SIDE_COLORS } from './sides.js';

const CSS = `
.bdj-phone { position: fixed; inset: 0; display: flex; flex-direction: column; box-sizing: border-box;
  background: var(--bdj-bg, #1f2733); color: var(--bdj-ink, #fff);
  font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; font-weight: 700;
  padding: max(12px, env(safe-area-inset-top)) max(16px, env(safe-area-inset-right))
    max(16px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left));
  user-select: none; -webkit-user-select: none; touch-action: none; -webkit-touch-callout: none;
  transition: background-color 0.2s; }
.bdj-phone [hidden] { display: none !important; }
.bdj-head { display: flex; align-items: center; justify-content: center; gap: 10px; }
.bdj-head svg { width: clamp(36px, 7dvh, 56px); height: auto; flex: 0 0 auto; }
.bdj-who { font-size: clamp(18px, 3.6dvh, 26px); font-weight: 900; }
.bdj-stats { display: flex; gap: 12px; justify-content: center; margin-top: 6px; font-size: clamp(16px, 3dvh, 22px);
  font-variant-numeric: tabular-nums; }
.bdj-stats span { padding: 2px 12px; border-radius: 999px; background: rgba(0,0,0,0.18); }
.bdj-stage { position: relative; flex: 1; min-height: 0; }
.bdj-note { position: absolute; top: 0; left: 50%; transform: translateX(-50%); z-index: 3; padding: 6px 12px;
  border-radius: 12px; background: #fff5d3; color: #6e5200; font-size: 14px; white-space: nowrap;
  pointer-events: none; }
.bdj-message { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center;
  justify-content: center; gap: 10px; padding: 0 12px; text-align: center; }
.bdj-message h1 { margin: 0; font-size: clamp(24px, 5.5dvh, 40px); font-weight: 900; }
.bdj-message p { margin: 0; font-size: clamp(15px, 2.8dvh, 20px); opacity: 0.9; }
.bdj-message .bdj-big { font-size: clamp(40px, 9dvh, 72px); font-weight: 900; opacity: 1;
  font-variant-numeric: tabular-nums; }
.bdj-ready { display: inline-flex; align-items: center; justify-content: center; gap: 10px; margin-top: 8px;
  min-width: 60%; padding: 18px 24px; border: 0; border-radius: 24px; font: inherit;
  font-size: clamp(20px, 4dvh, 28px); font-weight: 900; background: #fff; color: #14161a;
  box-shadow: 0 8px 0 rgba(0,0,0,0.3); touch-action: manipulation; cursor: pointer;
  transition: background-color 0.15s, color 0.15s; }
.bdj-ready:active { transform: translateY(8px); box-shadow: none; }
.bdj-ready:disabled { opacity: 0.6; }
.bdj-ready svg { width: 1.1em; height: 1.1em; flex: 0 0 auto; }
.bdj-ready .bdj-check, .bdj-ready .bdj-undo { display: none; }
.bdj-ready[data-ready='true'] { background: #1f9d55; color: #fff; box-shadow: 0 8px 0 #146c3a; }
.bdj-ready[data-ready='true'] .bdj-check { display: inline-flex; }
@media (hover: hover) {
  .bdj-ready[data-ready='true']:hover { background: #5b6472; box-shadow: 0 8px 0 #3b414b; }
  .bdj-ready[data-ready='true']:hover .bdj-check, .bdj-ready[data-ready='true']:hover .bdj-label { display: none; }
  .bdj-ready[data-ready='true']:hover .bdj-undo { display: inline; }
}
.bdj-ready[data-ready='true']:focus-visible { background: #5b6472; box-shadow: 0 8px 0 #3b414b; }
.bdj-ready[data-ready='true']:focus-visible .bdj-check,
.bdj-ready[data-ready='true']:focus-visible .bdj-label { display: none; }
.bdj-ready[data-ready='true']:focus-visible .bdj-undo { display: inline; }
.bdj-banner { position: absolute; top: 8px; left: 0; right: 0; z-index: 2; margin: 0 auto; width: fit-content;
  max-width: 100%; box-sizing: border-box; padding: 8px 16px; border-radius: 14px; background: #fff;
  color: #b42318; text-align: center; font-size: clamp(18px, 3.4dvh, 24px); font-weight: 900;
  box-shadow: 0 4px 12px rgba(0,0,0,0.25); pointer-events: none; }
.bdj-control { position: absolute; inset: 0; display: flex; justify-content: center;
  padding: clamp(20px, 4dvh, 40px) 0 clamp(12px, 3dvh, 28px); box-sizing: border-box; }
.bdj-slider { position: relative; width: min(40vw, 170px); height: 100%; touch-action: none; cursor: grab; }
.bdj-track { position: absolute; inset: 0; border-radius: 36px; background: rgba(0,0,0,0.25);
  box-shadow: inset 0 0 0 3px rgba(255,255,255,0.5); overflow: hidden; pointer-events: none; }
.bdj-fill { position: absolute; left: 0; right: 0; bottom: 0; background: rgba(255,255,255,0.28); }
.bdj-rail { position: absolute; left: 12px; right: 12px; top: 32px; bottom: 32px; pointer-events: none; }
.bdj-real { position: absolute; left: 6%; right: 6%; height: 6px; margin-bottom: -3px; border-radius: 3px;
  background: rgba(255,255,255,0.55); }
.bdj-slider[data-limit='true'] .bdj-real { background: #ffd166; box-shadow: 0 0 10px #ffd166; }
.bdj-thumb { position: absolute; left: 0; right: 0; height: 44px; margin-bottom: -22px; border-radius: 22px;
  background: #fff; box-shadow: 0 6px 0 rgba(0,0,0,0.3); }
.bdj-hint { position: absolute; left: 0; right: 0; top: 40%; padding: 0 12px; text-align: center;
  font-size: clamp(13px, 2.4dvh, 17px); pointer-events: none; }
.bdj-overlay { position: absolute; inset: 0; z-index: 4; display: flex; flex-direction: column; align-items: center;
  justify-content: center; gap: 14px; padding: 24px; text-align: center; color: #fff;
  background: rgba(0,0,0,0.35); pointer-events: none; }
.bdj-overlay[data-kind='waiting'] { background: rgba(48,52,60,0.78); backdrop-filter: grayscale(1) blur(2px);
  -webkit-backdrop-filter: grayscale(1) blur(2px); }
.bdj-overlay h2 { margin: 0; font-size: clamp(24px, 5dvh, 36px); font-weight: 900; }
.bdj-overlay p { margin: 0; font-size: clamp(15px, 2.8dvh, 20px); opacity: 0.9; max-width: 22em; }
.bdj-overlay .bdj-big { font-size: clamp(72px, 18dvh, 140px); font-weight: 900; opacity: 1; line-height: 1;
  font-variant-numeric: tabular-nums; text-shadow: 0 4px 16px rgba(0,0,0,0.4); }
.bdj-clock { width: clamp(64px, 12dvh, 96px); height: auto; }
.bdj-clock-hand { transform-origin: 32px 32px; animation: bdj-tick 4s steps(12) infinite; }
@keyframes bdj-tick { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .bdj-phone, .bdj-ready { transition: none; }
  .bdj-clock-hand { animation: none; } }
`;

type Context = ExperienceUiContext<BandejaPublicState, BandejaPrivateState>;

const NEUTRAL = { fill: '#1f2733', ink: '#ffffff' } as const;
const SCORE_VIBRATION = [60];
const LOSS_VIBRATION = [90, 40, 140];
const NO_CONTEXT_MENU = (event: Event) => {
  event.preventDefault();
};

function capture(target: HTMLElement, pointerId: number): void {
  try {
    target.setPointerCapture(pointerId);
  } catch {
    // Not every environment supports capture; pointerup and pointercancel still release.
  }
}

/** The vertical slider of the player's end. */
interface EndSlider {
  readonly element: HTMLElement;
  /** The level the player asks for, 0..LEVEL_MAX. */
  level(): number;
  /** Moves the thumb without a finger: to the bottom for a new match, or to the end's height after a reload. */
  reset(level: number): void;
  /** Where the end really is, and whether the bar is at the tilt limit. */
  showReal(level: number | null, atLimit: boolean): void;
}

/** Distance from each end of the track to the ends of the rail (the `.bdj-rail` top and bottom). */
const RAIL_INSET = '32px';

const percent = (level: number) => `${String((level / LEVEL_MAX) * 100)}%`;

function createSlider(doc: Document, t: Translate, changed: () => void): EndSlider {
  const slider = el(doc, 'div', 'bdj-slider');
  slider.dataset.testid = 'bandeja-slider';
  slider.setAttribute('role', 'slider');
  slider.setAttribute('aria-label', t('bandeja.controller.slider'));
  slider.setAttribute('aria-orientation', 'vertical');
  slider.setAttribute('aria-valuemin', '0');
  slider.setAttribute('aria-valuemax', String(LEVEL_MAX));
  const track = el(doc, 'div', 'bdj-track');
  const fill = el(doc, 'div', 'bdj-fill');
  track.append(fill);
  // The thumb travels along the rail, inset from the ends of the track so it never sticks out of it.
  const rail = el(doc, 'div', 'bdj-rail');
  rail.dataset.testid = 'bandeja-rail';
  const real = el(doc, 'div', 'bdj-real');
  real.dataset.testid = 'bandeja-end-marker';
  const thumb = el(doc, 'div', 'bdj-thumb');
  rail.append(real, thumb);
  const hint = el(doc, 'div', 'bdj-hint', t('bandeja.controller.sliderHint'));
  slider.append(track, rail, hint);

  let pointer: number | null = null;
  let current = 0;
  const show = (level: number) => {
    current = level;
    slider.dataset.level = String(level);
    slider.setAttribute('aria-valuenow', String(level));
    slider.setAttribute(
      'aria-valuetext',
      t('bandeja.controller.sliderValue', { percent: Math.round((level / LEVEL_MAX) * 100) }),
    );
    // The fill reaches the thumb's centre: the rail's inset below it, plus the level along the rail.
    fill.style.height = `calc(${RAIL_INSET} + (100% - 2 * ${RAIL_INSET}) * ${String(level / LEVEL_MAX)})`;
    thumb.style.bottom = percent(level);
    hint.hidden = level > 0;
    changed();
  };
  const levelAt = (clientY: number) => {
    const rect = rail.getBoundingClientRect();
    if (rect.height <= 0) return current;
    const fraction = (rect.bottom - clientY) / rect.height;
    return Math.min(Math.max(Math.round(fraction * LEVEL_MAX), 0), LEVEL_MAX);
  };
  slider.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    capture(slider, event.pointerId);
    pointer = event.pointerId;
    show(levelAt(event.clientY));
  });
  slider.addEventListener('pointermove', (event) => {
    if (event.pointerId !== pointer) return;
    const level = levelAt(event.clientY);
    if (level !== current) show(level);
  });
  // The thumb stays where it is released: the player holds a height without keeping a finger on it (GDD §4).
  const release = (event: PointerEvent) => {
    if (event.pointerId === pointer) pointer = null;
  };
  slider.addEventListener('pointerup', release);
  slider.addEventListener('pointercancel', release);
  slider.addEventListener('lostpointercapture', release);
  slider.addEventListener('contextmenu', NO_CONTEXT_MENU);
  show(0);
  return {
    element: slider,
    level: () => current,
    reset(level) {
      pointer = null;
      show(Math.min(Math.max(Math.round(level), 0), LEVEL_MAX));
    },
    showReal(level, atLimit) {
      real.hidden = level === null;
      if (level !== null) real.style.bottom = percent(Math.min(Math.max(level, 0), LEVEL_MAX));
      slider.dataset.limit = String(atLimit);
    },
  };
}

/** Mounts the phone in `element`; returns the unmount function that removes everything it created. */
export function mountBandejaController(element: HTMLElement, context: Context): () => void {
  const doc = element.ownerDocument;
  const t: Translate = (key, params) => context.t(key, params);
  const clock = (ms: number) => formatClock(t, context.locale, ms);
  const number = (value: number) => formatNumber(context.locale, value);

  const style = el(doc, 'style');
  style.textContent = CSS;
  const root = el(doc, 'div', 'bdj-phone');
  root.dataset.testid = 'bandeja-controller';

  const header = el(doc, 'header');
  const head = el(doc, 'div', 'bdj-head');
  const iconBox = el(doc, 'span');
  const who = el(doc, 'span', 'bdj-who');
  head.append(iconBox, who);
  const stats = el(doc, 'div', 'bdj-stats');
  const scoreChip = el(doc, 'span');
  scoreChip.dataset.testid = 'bandeja-score';
  const clockChip = el(doc, 'span');
  stats.append(scoreChip, clockChip);
  header.append(head, stats);
  const stage = el(doc, 'div', 'bdj-stage');
  const note = el(doc, 'div', 'bdj-note', t('bandeja.controller.reconnecting'));
  note.setAttribute('role', 'status');

  const message = el(doc, 'div', 'bdj-message');
  message.dataset.testid = 'bandeja-message';
  const title = el(doc, 'h1');
  const big = el(doc, 'p', 'bdj-big');
  const body = el(doc, 'p');
  // Ready is a toggle: green with a check once pressed; under a mouse or keyboard focus it offers to undo it.
  const ready = el(doc, 'button', 'bdj-ready');
  ready.type = 'button';
  ready.dataset.testid = 'bandeja-ready';
  const readyCheck = el(doc, 'span', 'bdj-check');
  readyCheck.append(createCheckIcon(doc));
  const readyLabel = el(doc, 'span', 'bdj-label', t('bandeja.controller.ready'));
  const readyUndo = el(doc, 'span', 'bdj-undo', t('bandeja.controller.unready'));
  ready.append(readyCheck, readyLabel, readyUndo);
  message.append(title, big, body, ready);

  const banner = el(doc, 'div', 'bdj-banner');
  banner.setAttribute('role', 'status');

  // Countdowns and the wait for a partner cover the whole phone without moving the slider under them; touches go
  // through, so the player can still set a height.
  const overlay = el(doc, 'div', 'bdj-overlay');
  overlay.dataset.testid = 'bandeja-overlay';
  overlay.setAttribute('role', 'status');
  const overlayClock = createClockIcon(doc);
  const overlayTitle = el(doc, 'h2');
  const overlayBig = el(doc, 'p', 'bdj-big');
  const overlayBody = el(doc, 'p');
  overlay.append(overlayClock, overlayTitle, overlayBig, overlayBody);

  const sender = createInputSender({
    send: (type, payload) => context.sendCommand(type, payload),
    now: () => Date.now(),
    setTimer: (run, ms) => setTimeout(run, ms),
    clearTimer: (handle) => {
      clearTimeout(handle as ReturnType<typeof setTimeout>);
    },
    firstSeq: initialSeq(Date.now()),
  });
  let live = false;
  const slider = createSlider(doc, t, () => {
    if (live) sender.set(slider.level());
  });
  const control = el(doc, 'div', 'bdj-control');
  control.append(slider.element);

  stage.append(message, control, banner, note);
  root.append(header, stage, overlay);
  element.append(style, root);

  /** A Ready toggle is on its way: one tap, one command. */
  let toggling = false;
  ready.addEventListener('click', () => {
    if (toggling) return;
    const wanted = !phoneViewOf(context.getSnapshot(), context.viewer.isHost).ready;
    toggling = true;
    ready.disabled = true;
    void context
      .sendCommand(BANDEJA_COMMANDS.readySet, { ready: wanted })
      .catch(() => undefined)
      .finally(() => {
        toggling = false;
        render();
      });
  });

  const vibrate = (pattern: number[]) => {
    const nav = doc.defaultView?.navigator;
    if (nav && 'vibrate' in nav) nav.vibrate(pattern);
  };
  const offEvent = context.onEvent((event) => {
    if (event.type === BANDEJA_EVENTS.targetScored) vibrate(SCORE_VIBRATION);
    else if (event.type === BANDEJA_EVENTS.ballLost) vibrate(LOSS_VIBRATION);
  });

  let iconSide: string | null = null;
  let lastMatchId: number | null = null;

  function renderMessage(view: PhoneView): void {
    title.textContent = '';
    big.textContent = '';
    body.textContent = '';
    ready.hidden = true;
    switch (view.screen) {
      case 'connecting':
        title.textContent = t('bandeja.controller.connecting');
        break;
      case 'host':
        title.textContent = t('bandeja.controller.hostTitle');
        body.textContent = t('bandeja.controller.hostBody');
        break;
      case 'noSeat':
        title.textContent = t('bandeja.controller.noSeat');
        break;
      case 'alone':
        title.textContent = t('bandeja.controller.alone');
        body.textContent = t('bandeja.controller.aloneBody');
        break;
      case 'lobby': {
        const partner = view.partner;
        title.textContent = t(
          view.ready ? 'bandeja.controller.youAreReady' : 'bandeja.controller.pressReady',
        );
        body.textContent = t(
          !partner?.online
            ? 'bandeja.controller.partnerOffline'
            : partner.ready
              ? 'bandeja.controller.partnerReady'
              : 'bandeja.controller.partnerNotReady',
          { nickname: partner?.nickname ?? '' },
        );
        ready.hidden = false;
        ready.disabled = toggling;
        // Both set: only the host starts the match (GDD §3).
        readyLabel.textContent = t(
          view.ready && partner?.ready === true
            ? 'bandeja.controller.waitingHost'
            : 'bandeja.controller.ready',
        );
        ready.dataset.ready = String(view.ready);
        ready.setAttribute('aria-pressed', String(view.ready));
        break;
      }
      case 'results': {
        const result = view.result;
        title.textContent = t(
          result?.completed ? 'bandeja.controller.completed' : 'bandeja.controller.timeUp',
        );
        big.textContent = t('bandeja.controller.targets', {
          score: number(result?.targetsScored ?? view.score),
          count: result?.targetsTotal ?? view.targetsTotal,
          total: number(result?.targetsTotal ?? view.targetsTotal),
        });
        if (result?.remainingMs !== null && result?.remainingMs !== undefined) {
          body.textContent = t('bandeja.controller.remaining', { time: clock(result.remainingMs) });
        } else if (result && result.bombs > 0) {
          body.textContent = t('bandeja.controller.bombs', {
            bombs: number(result.bombs),
            points: number(result.score),
          });
        }
        break;
      }
      case 'countdown':
      case 'paused':
      case 'playing':
        break;
    }
  }

  function renderOverlay(view: PhoneView): void {
    const counting =
      view.screen === 'countdown' || (view.screen === 'paused' && view.countdownSeconds > 0);
    const waiting = view.screen === 'paused' && !counting;
    overlay.hidden = !counting && !waiting;
    overlay.dataset.kind = waiting ? 'waiting' : 'countdown';
    overlayClock.style.display = waiting ? '' : 'none';
    overlayTitle.textContent = t(
      waiting ? 'bandeja.controller.waitingPartner' : 'bandeja.controller.getReady',
    );
    overlayBig.textContent = counting ? number(Math.max(1, view.countdownSeconds)) : '';
    overlayBig.hidden = !counting;
    overlayBody.textContent = waiting ? t('bandeja.controller.waitingPartnerBody') : '';
    overlayBody.hidden = !waiting;
  }

  function render(): void {
    const view = phoneViewOf(context.getSnapshot(), context.viewer.isHost);
    const { screen } = view;
    root.dataset.screen = screen;
    note.hidden = !view.reconnecting;

    const color = view.side ? SIDE_COLORS[view.side] : NEUTRAL;
    root.style.setProperty('--bdj-bg', color.fill);
    root.style.setProperty('--bdj-ink', color.ink);
    head.hidden = view.side === null;
    if (view.side && iconSide !== view.side) {
      iconSide = view.side;
      iconBox.replaceChildren(createSideIcon(doc, view.side, color.ink));
    }
    if (view.side) {
      who.textContent = t(
        view.side === 'left' ? 'bandeja.controller.youAre.left' : 'bandeja.controller.youAre.right',
      );
    }

    stats.hidden = !(screen === 'playing' || screen === 'paused' || screen === 'countdown');
    scoreChip.textContent = t('bandeja.controller.score', {
      score: number(view.score),
      total: number(view.targetsTotal),
    });
    clockChip.textContent = clock(view.remainingMs);

    // A new match starts from level 0 on the server: the thumb goes back to the bottom with it (GDD §3). A phone
    // mounted in the middle of a match (a reload) starts from where its end really is, so the bar does not drop.
    if (view.sliderLive && view.matchId !== lastMatchId) {
      const resuming = lastMatchId === null && screen !== 'countdown';
      lastMatchId = view.matchId;
      slider.reset(resuming ? (view.endLevel ?? 0) : 0);
      sender.reset();
    }
    const wasLive = live;
    live = view.sliderLive;
    control.hidden = !live;
    if (live && !wasLive) {
      sender.reset();
      sender.set(slider.level());
    } else if (!live && wasLive) {
      sender.reset();
    }
    slider.showReal(view.endLevel, view.atLimit);

    banner.hidden = !(screen === 'playing' && view.lowerBar);
    if (!banner.hidden) banner.textContent = t(`bandeja.controller.lowerBar.${view.lostIn}`);
    message.hidden = live;
    renderMessage(view);
    renderOverlay(view);
  }

  const unsubscribe = context.subscribe(render);
  render();

  return () => {
    unsubscribe();
    offEvent();
    sender.dispose();
    style.remove();
    root.remove();
  };
}
