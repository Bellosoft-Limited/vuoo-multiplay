// Super Autorama phone (GDD §4, §7): portrait, one hand, the background in the player's car colour. In a race it is
// a throttle: one big trigger (`hold`) or a 32-step slider (`analog`), with a power-up button above it when the room
// has power-ups (GDD §13). While the throttle is live, a message (the countdown, off the track) floats over the
// controls instead of taking their room. In a cup it also shows the round, the player's cup points and the final
// standing (GDD §14). It sends only the throttle level and shows
// what the server published; it decides nothing. Every text goes through `t()` and is set with `textContent`.
// Pointer handling follows Stackles: pointer capture, released on pointerup, pointercancel and lostpointercapture.
import type { ExperienceUiContext } from '@vuoo/experience-sdk/client';
import { formatNumber } from '@vuoo/i18n';

import {
  SUPERAUTORAMA_COMMANDS,
  THROTTLE_MAX,
  type DeslotCause,
  type SuperautoramaPrivateState,
  type SuperautoramaPublicState,
  type ThrottleMode,
} from '../contracts.js';
import type { SuperautoramaKey } from '../catalogs.js';
import { laneColor } from './colors.js';
import { phoneViewOf, type PhoneView } from './controller-model.js';
import { configurationOf } from './configuration.js';
import { el, formatRaceTime, type Translate } from './dom.js';
import { POWER_UP_ICONS } from './icons.js';
import { createInputSender, initialSeq } from './input-sender.js';

const CSS = `
.sa-phone { position: fixed; inset: 0; display: flex; flex-direction: column; box-sizing: border-box;
  background: var(--sa-bg, #2a2e35); color: var(--sa-ink, #fff);
  font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; font-weight: 700;
  padding: max(10px, env(safe-area-inset-top)) max(14px, env(safe-area-inset-right))
    max(12px, env(safe-area-inset-bottom)) max(14px, env(safe-area-inset-left));
  user-select: none; -webkit-user-select: none; touch-action: none; -webkit-touch-callout: none;
  transition: background-color 0.2s; }
.sa-phone [hidden] { display: none !important; }
.sa-status { display: flex; flex-direction: column; align-items: center; gap: 4px; flex: 0 0 auto; text-align: center; }
.sa-who { font-size: clamp(20px, 4.4dvh, 32px); font-weight: 900; }
.sa-stats { display: flex; gap: 14px; justify-content: center; font-size: clamp(16px, 3.2dvh, 24px); }
.sa-stats span { padding: 2px 12px; border-radius: 999px; background: rgba(0,0,0,0.16); }
.sa-cup { display: flex; flex-wrap: wrap; justify-content: center; gap: 4px 12px;
  font-size: clamp(13px, 2.4dvh, 18px); opacity: 0.9; }
.sa-message .sa-points { font-size: clamp(22px, 4.6dvh, 36px); font-weight: 900; opacity: 1; }
.sa-note { margin-top: 6px; padding: 6px 12px; border-radius: 12px; background: #fff5d3; color: #6e5200;
  text-align: center; font-size: 14px; }
.sa-message { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 10px; padding: 0 12px; text-align: center; min-height: 0; }
.sa-message h1 { margin: 0; font-size: clamp(26px, 6dvh, 44px); font-weight: 900; }
.sa-message p { margin: 0; font-size: clamp(16px, 3dvh, 22px); opacity: 0.85; }
.sa-message .sa-big { font-size: clamp(32px, 7dvh, 60px); font-weight: 900; opacity: 1; font-variant-numeric: tabular-nums; }
.sa-lights { display: flex; justify-content: center; gap: 14px; padding: 12px 18px; margin: 0 auto;
  border-radius: 22px; background: #1c1e22; }
.sa-lights i { width: clamp(36px, 8dvh, 64px); aspect-ratio: 1; border-radius: 50%; background: #461818; }
.sa-lights i[data-on='red'] { background: #eb2828; box-shadow: 0 0 18px #eb2828; }
.sa-lights i[data-on='green'] { background: #3cdc5a; box-shadow: 0 0 18px #3cdc5a; }
.sa-control { flex: 0 0 70%; display: flex; min-height: 0; margin-top: auto; padding-top: 10px; box-sizing: border-box; }
.sa-control[data-dim='true'] { opacity: 0.55; }
/* While the throttle is live the message is a card over the controls: they keep their size and touches go through. */
.sa-phone[data-live='true'] .sa-message { position: absolute; z-index: 2; top: 50%; flex: none; box-sizing: border-box;
  left: max(18px, env(safe-area-inset-left)); right: max(18px, env(safe-area-inset-right)); max-height: 80%;
  padding: 20px 18px; border-radius: 28px; background: rgba(20,22,26,0.9); color: #fff;
  box-shadow: 0 14px 44px rgba(0,0,0,0.45); pointer-events: none; transform: translateY(-50%);
  animation: sa-pop 0.18s ease-out; }
@keyframes sa-pop { from { opacity: 0; transform: translateY(-50%) scale(0.92); }
  to { opacity: 1; transform: translateY(-50%) scale(1); } }
.sa-trigger { flex: 1; border: 0; border-radius: 32px; background: rgba(255,255,255,0.92); color: #14161a;
  font: inherit; font-size: clamp(22px, 5dvh, 40px); font-weight: 900; box-shadow: 0 10px 0 rgba(0,0,0,0.3);
  touch-action: none; transition: transform 0.05s, box-shadow 0.05s; padding: 16px; }
.sa-trigger[data-down='true'] { transform: translateY(10px); box-shadow: 0 0 0 rgba(0,0,0,0.3); background: #fff; }
.sa-trigger span { pointer-events: none; }
.sa-slider { position: relative; flex: 1; display: flex; justify-content: center; touch-action: none; }
.sa-slider-track { position: relative; width: min(46vw, 200px); height: 100%; border-radius: 32px;
  background: rgba(0,0,0,0.22); box-shadow: inset 0 0 0 3px rgba(255,255,255,0.5); overflow: hidden; pointer-events: none; }
.sa-slider-fill { position: absolute; left: 0; right: 0; bottom: 0; background: rgba(255,255,255,0.85); }
.sa-slider-notch { position: absolute; left: 18%; right: 18%; height: 3px; border-radius: 2px; background: rgba(0,0,0,0.25); }
.sa-slider-hint { position: absolute; left: 0; right: 0; top: 8px; text-align: center; font-size: clamp(14px, 2.6dvh, 18px); pointer-events: none; }

.sa-power { flex: 0 0 auto; display: flex; align-items: center; gap: 12px; margin-top: 10px; padding: 10px 16px;
  border: 0; border-radius: 22px; background: rgba(0,0,0,0.22); color: inherit; font: inherit; text-align: start;
  min-height: 64px; touch-action: manipulation; box-shadow: inset 0 0 0 3px rgba(255,255,255,0.35); }
.sa-power:enabled { background: #fff; color: #14161a; box-shadow: 0 6px 0 rgba(0,0,0,0.3); }
.sa-power:enabled:active { transform: translateY(6px); box-shadow: none; }
.sa-power-icon { font-size: 34px; line-height: 1; width: 40px; text-align: center; }
.sa-power-text { display: flex; flex-direction: column; gap: 2px; }
.sa-power-name { font-size: clamp(18px, 3.4dvh, 24px); font-weight: 900; }
.sa-power-hint { font-size: 14px; font-weight: 600; opacity: 0.8; }
.sa-stats .sa-effect { background: #fff; color: #14161a; }
@media (prefers-reduced-motion: reduce) {
  .sa-trigger, .sa-phone, .sa-power { transition: none; }
  .sa-phone[data-live='true'] .sa-message { animation: none; } }
`;

type Context = ExperienceUiContext<SuperautoramaPublicState, SuperautoramaPrivateState>;

const NEUTRAL = { fill: '#2a2e35', ink: '#ffffff' } as const;
const NO_CONTEXT_MENU = (event: Event) => {
  event.preventDefault();
};
const DESLOT_VIBRATION = [90, 40, 140];
/** What the phone says while the car is off, by what put it off. */
const OFF_TEXTS: Readonly<
  Record<DeslotCause, { title: SuperautoramaKey; hint: SuperautoramaKey }>
> = {
  curve: { title: 'superautorama.controller.offTitle', hint: 'superautorama.controller.offHint' },
  banana: {
    title: 'superautorama.controller.bananaTitle',
    hint: 'superautorama.controller.bananaHint',
  },
  crash: {
    title: 'superautorama.controller.crashTitle',
    hint: 'superautorama.controller.crashHint',
  },
};
const NOTCH_EVERY = 4;

/** A control that turns pointers into a throttle level, 0..THROTTLE_MAX. */
interface ThrottleControl {
  readonly element: HTMLElement;
  /** Current level the player is asking for. */
  level(): number;
  /** Releases every pointer (the race ended, or the control was hidden). */
  release(): void;
}

function capture(target: HTMLElement, pointerId: number): void {
  try {
    target.setPointerCapture(pointerId);
  } catch {
    // Not every environment supports capture; pointerup and pointercancel still release.
  }
}

function createTrigger(doc: Document, t: Translate, changed: () => void): ThrottleControl {
  const button = el(doc, 'button', 'sa-trigger');
  button.type = 'button';
  button.dataset.testid = 'superautorama-trigger';
  button.dataset.down = 'false';
  button.setAttribute('aria-label', t('superautorama.controller.trigger'));
  const label = el(doc, 'span', '', t('superautorama.controller.hold'));
  button.append(label);
  const pointers = new Set<number>();
  const refresh = () => {
    const down = pointers.size > 0;
    button.dataset.down = String(down);
    label.textContent = t(
      down ? 'superautorama.controller.holding' : 'superautorama.controller.hold',
    );
    changed();
  };
  button.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    capture(button, event.pointerId);
    pointers.add(event.pointerId);
    refresh();
  });
  const release = (event: PointerEvent) => {
    if (pointers.delete(event.pointerId)) refresh();
  };
  button.addEventListener('pointerup', release);
  button.addEventListener('pointercancel', release);
  button.addEventListener('lostpointercapture', release);
  button.addEventListener('contextmenu', NO_CONTEXT_MENU);
  return {
    element: button,
    level: () => (pointers.size > 0 ? THROTTLE_MAX : 0),
    release() {
      if (pointers.size === 0) return;
      pointers.clear();
      refresh();
    },
  };
}

function createSlider(doc: Document, t: Translate, changed: () => void): ThrottleControl {
  const slider = el(doc, 'div', 'sa-slider');
  slider.dataset.testid = 'superautorama-slider';
  slider.setAttribute('role', 'slider');
  slider.setAttribute('aria-label', t('superautorama.controller.slider'));
  slider.setAttribute('aria-orientation', 'vertical');
  slider.setAttribute('aria-valuemin', '0');
  slider.setAttribute('aria-valuemax', String(THROTTLE_MAX));
  const track = el(doc, 'div', 'sa-slider-track');
  const fill = el(doc, 'div', 'sa-slider-fill');
  track.append(fill);
  // A notch every 4 steps: 32 lines would only blur the slider.
  for (let step = NOTCH_EVERY; step < THROTTLE_MAX; step += NOTCH_EVERY) {
    const notch = el(doc, 'div', 'sa-slider-notch');
    notch.style.bottom = `${String((step / THROTTLE_MAX) * 100)}%`;
    track.append(notch);
  }
  const hint = el(doc, 'div', 'sa-slider-hint', t('superautorama.controller.sliderHint'));
  slider.append(track, hint);

  let pointer: number | null = null;
  let current = 0;
  const show = (level: number) => {
    current = level;
    slider.dataset.level = String(level);
    slider.setAttribute('aria-valuenow', String(level));
    slider.setAttribute(
      'aria-valuetext',
      t('superautorama.controller.sliderValue', { level, max: THROTTLE_MAX }),
    );
    fill.style.height = `${String((level / THROTTLE_MAX) * 100)}%`;
    hint.hidden = level > 0;
    changed();
  };
  const levelAt = (clientY: number) => {
    const rect = slider.getBoundingClientRect();
    if (rect.height <= 0) return THROTTLE_MAX;
    const fraction = (rect.bottom - clientY) / rect.height;
    return Math.min(Math.max(Math.round(fraction * THROTTLE_MAX), 0), THROTTLE_MAX);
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
  // Spring-loaded like a real slot-car controller: letting go means no throttle.
  const release = (event: PointerEvent) => {
    if (event.pointerId !== pointer) return;
    pointer = null;
    show(0);
  };
  slider.addEventListener('pointerup', release);
  slider.addEventListener('pointercancel', release);
  slider.addEventListener('lostpointercapture', release);
  slider.addEventListener('contextmenu', NO_CONTEXT_MENU);
  show(0);
  return {
    element: slider,
    level: () => current,
    release() {
      if (pointer === null && current === 0) return;
      pointer = null;
      show(0);
    },
  };
}

/** Mounts the phone in `element`; returns the unmount function that removes everything it created. */
export function mountSuperautoramaController(element: HTMLElement, context: Context): () => void {
  const doc = element.ownerDocument;
  const t: Translate = (key, params) => context.t(key, params);
  const time = (ms: number) => formatRaceTime(t, context.locale, ms);
  const configuration = configurationOf(context.configuration);
  const mode: ThrottleMode = configuration.throttleMode;

  const style = el(doc, 'style');
  style.textContent = CSS;
  const root = el(doc, 'div', 'sa-phone');
  root.dataset.testid = 'superautorama-controller';
  root.dataset.mode = mode;

  const status = el(doc, 'header', 'sa-status');
  status.dataset.testid = 'superautorama-phase';
  const who = el(doc, 'div', 'sa-who');
  const stats = el(doc, 'div', 'sa-stats');
  const lapChip = el(doc, 'span');
  const positionChip = el(doc, 'span');
  const shieldChip = el(doc, 'span', 'sa-effect');
  const boostChip = el(doc, 'span', 'sa-effect');
  stats.append(lapChip, positionChip, shieldChip, boostChip);
  // In a cup: the round and the player's place in the standings.
  const cupLine = el(doc, 'div', 'sa-cup');
  cupLine.dataset.testid = 'superautorama-cup-line';
  const cupRound = el(doc, 'span');
  const cupStanding = el(doc, 'span');
  cupLine.append(cupRound, cupStanding);
  status.append(who, stats, cupLine);
  const note = el(doc, 'div', 'sa-note', t('superautorama.controller.reconnecting'));

  const message = el(doc, 'div', 'sa-message');
  message.dataset.testid = 'superautorama-message';
  const title = el(doc, 'h1');
  const body = el(doc, 'p');
  const big = el(doc, 'p', 'sa-big');
  const extra = el(doc, 'p');
  const pointsLine = el(doc, 'p', 'sa-points');
  pointsLine.dataset.testid = 'superautorama-round-points';
  const lights = el(doc, 'div', 'sa-lights');
  const bulbs = [el(doc, 'i'), el(doc, 'i'), el(doc, 'i')];
  lights.append(...bulbs);
  message.append(lights, title, big, pointsLine, body, extra);

  const power = el(doc, 'button', 'sa-power');
  power.type = 'button';
  power.dataset.testid = 'superautorama-powerup';
  const powerIcon = el(doc, 'span', 'sa-power-icon');
  powerIcon.setAttribute('aria-hidden', 'true');
  const powerText = el(doc, 'span', 'sa-power-text');
  const powerName = el(doc, 'span', 'sa-power-name');
  const powerHint = el(doc, 'span', 'sa-power-hint');
  powerText.append(powerName, powerHint);
  power.append(powerIcon, powerText);
  /** A use is on its way: one tap spends one power-up, so a second tap waits for the answer. */
  let using = false;
  power.addEventListener('click', () => {
    if (using || power.disabled) return;
    using = true;
    power.disabled = true;
    void context
      .sendCommand(SUPERAUTORAMA_COMMANDS.powerUpUse, {})
      .catch(() => undefined)
      .finally(() => {
        using = false;
        render();
      });
  });
  power.addEventListener('contextmenu', NO_CONTEXT_MENU);

  const controlBox = el(doc, 'div', 'sa-control');
  // The controls never change size while live: the message floats over them. The slider's level comes from where the
  // finger is on it, so a slider that changed size would change the level set for coming back on the track.
  controlBox.dataset.mode = mode;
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
  const onControl = () => {
    if (live) sender.set(control.level());
  };
  const control =
    mode === 'analog' ? createSlider(doc, t, onControl) : createTrigger(doc, t, onControl);
  controlBox.append(control.element);

  root.append(status, note, message, power, controlBox);
  element.append(style, root);

  let previous: PhoneView | null = null;
  let penaltyAt = 0;
  let penaltyTimer: ReturnType<typeof setInterval> | undefined;

  function showPenalty(view: PhoneView): void {
    const left = Math.max(0, view.penaltyMs - (Date.now() - penaltyAt));
    const seconds = Math.ceil(left / 1000);
    // Still off the track: the big number never reads 0 while the next state is on its way.
    big.textContent = formatNumber(context.locale, Math.max(1, seconds));
    body.textContent = t('superautorama.controller.offBody', { count: seconds });
  }

  /** The power-up button: only in rooms with power-ups, while the throttle is live (disabled off the track). */
  function renderPower(view: PhoneView): void {
    power.hidden = !configuration.powerUps || !view.throttleLive;
    if (power.hidden) return;
    const held = view.powerUp;
    power.dataset.powerUp = held ?? 'none';
    power.disabled = using || !view.powerUpReady;
    powerIcon.textContent = held ? POWER_UP_ICONS[held] : '';
    powerIcon.hidden = held === null;
    if (held === null) {
      powerName.textContent = t('superautorama.controller.powerUpNone');
      powerHint.hidden = true;
      power.removeAttribute('aria-label');
      return;
    }
    const name = t(`superautorama.powerUp.${held}`);
    powerName.textContent = name;
    powerHint.hidden = false;
    powerHint.textContent = t(
      view.noTarget
        ? 'superautorama.controller.powerUpNoTarget'
        : `superautorama.controller.powerUpHint.${held}`,
    );
    power.setAttribute('aria-label', t('superautorama.controller.powerUpButton', { name }));
  }

  function render(): void {
    const view = phoneViewOf(context.getSnapshot(), context.viewer.isHost);
    const { screen } = view;
    note.hidden = !view.reconnecting;
    root.dataset.screen = screen;
    status.dataset.phase = view.phase ?? 'connecting';

    const color = view.lane === null ? NEUTRAL : laneColor(view.lane);
    root.style.setProperty('--sa-bg', color.fill);
    root.style.setProperty('--sa-ink', color.ink);
    // In the lobby the colour is the title itself.
    who.hidden = view.lane === null || screen === 'lobby';
    if (view.lane !== null) {
      who.textContent = t('superautorama.controller.youAre', {
        color: t(laneColor(view.lane).nameKey),
      });
    }
    const driving = screen === 'racing' || screen === 'off' || screen === 'finished';
    stats.hidden = !driving || view.phase === 'results';
    lapChip.textContent = t('superautorama.controller.lap', { lap: view.lap, laps: view.laps });
    positionChip.hidden = view.position === null;
    positionChip.textContent = t('superautorama.controller.position', {
      position: view.position ?? 0,
    });
    shieldChip.hidden = view.shieldSeconds === 0 || screen !== 'racing';
    shieldChip.textContent = t('superautorama.controller.shieldOn', { count: view.shieldSeconds });
    boostChip.hidden = view.boostSeconds === 0 || screen !== 'racing';
    boostChip.textContent = t('superautorama.controller.boostOn', { count: view.boostSeconds });

    const cup = view.cup;
    cupLine.hidden =
      cup === null || screen === 'podium' || screen === 'full' || screen === 'connecting';
    if (cup) {
      cupRound.textContent = t('superautorama.controller.cupRound', {
        round: cup.round,
        rounds: cup.rounds,
      });
      cupStanding.textContent = t('superautorama.controller.cupStanding', {
        position: cup.position,
        count: cup.points,
      });
    }
    pointsLine.hidden = view.phase !== 'results' || view.roundPoints === null;
    pointsLine.textContent = t('superautorama.controller.roundPoints', {
      count: view.roundPoints ?? 0,
    });

    renderPower(view);

    // Throttle: live in countdown, racing and off the track (stored by the server, applied from "go").
    const wasLive = live;
    live = view.throttleLive;
    root.dataset.live = String(live);
    controlBox.hidden = !live;
    controlBox.dataset.dim = String(screen === 'off');
    if (live && !wasLive) {
      sender.reset();
      sender.set(control.level());
    } else if (!live && wasLive) {
      control.release();
      sender.reset();
    }

    if (screen === 'off' && (previous?.screen !== 'off' || previous.penaltyMs !== view.penaltyMs)) {
      // Counted down locally from the last penalty the server reported.
      penaltyAt = Date.now();
    }
    if (
      screen === 'off' &&
      previous &&
      previous.screen !== 'off' &&
      previous.raceId === view.raceId
    ) {
      const nav = doc.defaultView?.navigator;
      if (nav && 'vibrate' in nav) nav.vibrate(DESLOT_VIBRATION);
    }
    if (screen === 'off' && penaltyTimer === undefined) {
      penaltyTimer = setInterval(() => {
        if (previous) showPenalty(previous);
      }, 200);
    } else if (screen !== 'off' && penaltyTimer !== undefined) {
      clearInterval(penaltyTimer);
      penaltyTimer = undefined;
    }

    lights.hidden = screen !== 'countdown';
    const red = Math.min(3, Math.max(0, 4 - view.countdownSeconds));
    bulbs.forEach((bulb, index) => {
      bulb.dataset.on = view.countdownSeconds === 0 ? 'green' : index < red ? 'red' : 'off';
    });

    message.hidden = screen === 'racing';
    big.hidden = true;
    extra.hidden = true;
    body.hidden = false;
    switch (screen) {
      case 'connecting':
        title.textContent = t('superautorama.controller.connecting');
        body.hidden = true;
        break;
      case 'host':
        title.textContent = t('superautorama.controller.hostTitle');
        body.textContent = t('superautorama.controller.hostBody');
        break;
      case 'lobby':
        title.textContent = t('superautorama.controller.youAre', {
          color: t(laneColor(view.lane ?? 0).nameKey),
        });
        body.textContent = t('superautorama.controller.lobbyBody');
        break;
      case 'full':
        title.textContent = t('superautorama.controller.fullTitle');
        body.textContent = t('superautorama.controller.fullBody', {
          position: view.waitingPosition ?? 1,
        });
        break;
      case 'nextRace':
        title.textContent = t('superautorama.controller.nextRaceTitle');
        body.textContent = t('superautorama.controller.nextRaceBody');
        break;
      case 'countdown':
        title.textContent = t('superautorama.controller.countdownTitle');
        body.hidden = true;
        break;
      case 'racing':
        break;
      case 'off': {
        const texts = OFF_TEXTS[view.offCause ?? 'curve'];
        title.textContent = t(texts.title);
        big.hidden = false;
        showPenalty(view);
        extra.hidden = false;
        extra.textContent = t(texts.hint);
        break;
      }
      case 'finished':
        title.textContent = t('superautorama.controller.finishedTitle');
        big.hidden = false;
        big.textContent = t('superautorama.controller.position', {
          position: view.position ?? 0,
        });
        body.textContent =
          view.raceMs === null
            ? t('superautorama.controller.waitOthers')
            : t('superautorama.controller.raceTime', { time: time(view.raceMs) });
        break;
      case 'dnf':
        title.textContent = t('superautorama.controller.dnfTitle');
        body.textContent = t(
          view.phase === 'results'
            ? 'superautorama.controller.nextSoon'
            : 'superautorama.controller.dnfBody',
        );
        break;
      case 'out':
        title.textContent = t('superautorama.controller.outTitle');
        big.hidden = view.position === null;
        big.textContent = t('superautorama.controller.position', {
          position: view.position ?? 0,
        });
        body.textContent = t('superautorama.controller.outBody', { lap: view.outLap ?? 1 });
        break;
      case 'podium':
        title.textContent = t('superautorama.controller.podiumTitle');
        body.textContent = t('superautorama.controller.podiumBody', {
          position: cup?.position ?? 0,
          count: cup?.points ?? 0,
        });
        extra.hidden = false;
        extra.textContent = t('superautorama.controller.podiumNext');
        break;
    }
    if (
      (screen === 'finished' || screen === 'dnf' || screen === 'out') &&
      view.bestLapMs !== null
    ) {
      extra.hidden = false;
      extra.textContent = t('superautorama.controller.bestLap', { time: time(view.bestLapMs) });
    }
    previous = view;
  }

  render();
  const unsubscribe = context.subscribe(render);

  return () => {
    unsubscribe();
    if (penaltyTimer !== undefined) clearInterval(penaltyTimer);
    if (live) sender.set(0);
    sender.dispose();
    style.remove();
    root.remove();
  };
}
