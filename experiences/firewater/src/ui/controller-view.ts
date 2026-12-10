// Fire x Water phone (GDD §4, §7, §8): held in landscape, the background in the player's element colour with the
// character's shape. Four touch zones (◀ on the left edge and ▶ on the right, Action and Jump between them) send only
// the button mask; everything shown comes from the published state. Every text goes through `t()` and is set with
// `textContent`. Pointer handling follows Stackles: pointer capture, `touch-action: none`, and pointerup,
// pointercancel and lostpointercapture release; a finger that slides onto another zone presses that one instead,
// and one that slides off every zone releases.
import type { ExperienceEvent, ExperienceUiContext } from '@vuoo/experience-sdk/client';
import { formatNumber } from '@vuoo/i18n';

import {
  CONTROL_KEYS,
  DEATH_CAUSE_KEYS,
  ROLE_NAME_KEYS,
  ROLE_TIP_KEYS,
  YOU_ARE_KEYS,
  FAIL_REASON_KEYS,
  type FirewaterKey,
} from '../catalogs.js';
import {
  ELEMENTS,
  FIREWATER_EVENTS,
  INPUT_PHASES,
  levelStartedPayloadSchema,
  playerDiedPayloadSchema,
  type ButtonName,
  type DeathCause,
  type Element,
  type FirewaterPrivateState,
  type FirewaterPublicState,
} from '../contracts.js';
import {
  actionArt,
  arrowArt,
  characterArt,
  gemArt,
  heartArt,
  jumpArt,
  rotateArt,
} from './controller-art.js';
import { totalClearTimeMs } from '../rules/state.js';
import { maskOf, phoneViewOf, type PhoneView } from './controller-model.js';
import { createInputSender } from './input-sender.js';
import { levelSetOfRoom } from '../rules/levels/index.js';
import { clockText, finishedTitle, levelTitle, type Translate } from './text.js';

type Context = ExperienceUiContext<FirewaterPublicState, FirewaterPrivateState>;

interface Row {
  name: string;
  value: string;
  head?: boolean;
  /** A short status after the value (a player offline). */
  tag?: string;
}

/** Vibration on the player's own death: two short pulses. */
export const DEATH_VIBRATION = [90, 50, 160];
/** Respawn delay shown when the state does not say (GDD §5.5). */
const DEFAULT_RESPAWN_MS = 1500;

const CSS = `
.fw-phone { position: fixed; inset: 0; z-index: 0; display: flex; flex-direction: column; box-sizing: border-box;
  overflow: hidden; --fw-top: #2b3050; --fw-bottom: #151829; --fw-deep: #151829; --fw-glow: #8ea2ff;
  background: radial-gradient(130% 100% at 50% 110%, var(--fw-top), var(--fw-bottom));
  color: #fff; font-family: Nunito, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; font-weight: 700;
  padding: max(8px, env(safe-area-inset-top)) max(14px, env(safe-area-inset-right))
    max(10px, env(safe-area-inset-bottom)) max(14px, env(safe-area-inset-left));
  user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; touch-action: none;
  -webkit-tap-highlight-color: transparent; }
.fw-phone[data-element='fire'] { --fw-top: #f2661b; --fw-bottom: #9a3412; --fw-deep: #7c2d12; --fw-glow: #ffd34d; }
.fw-phone[data-element='water'] { --fw-top: #0b8fd6; --fw-bottom: #0b4f86; --fw-deep: #0c3d6e; --fw-glow: #c9f0ff; }
.fw-phone [hidden] { display: none !important; }
.fw-ph-shape { position: absolute; left: 50%; bottom: -14%; height: 112%; width: auto; transform: translateX(-50%);
  color: var(--fw-glow); opacity: 0.17; pointer-events: none; }
.fw-ph-hud { position: relative; z-index: 1; display: flex; align-items: center; gap: 10px; flex: 0 0 auto;
  min-height: 40px; font-size: clamp(14px, 4.4dvh, 20px);
  /* The player screen's full-screen button: 36 px, 8 px from the top-right corner. */
  padding-right: 38px; }
.fw-ph-who { display: flex; align-items: center; gap: 6px; font-weight: 900; font-size: 1.15em; margin-right: auto; }
.fw-ph-who svg { height: 1.7em; width: auto; }
.fw-ph-chip { display: flex; align-items: center; gap: 6px; padding: 4px 12px; border-radius: 999px;
  background: rgba(0, 0, 0, 0.24); font-variant-numeric: tabular-nums; white-space: nowrap; }
.fw-ph-chip svg { height: 1.25em; width: 1.25em; }
.fw-ph-hearts { gap: 3px; }
.fw-ph-heart[data-lost-now='true'] { animation: fw-ph-pop 0.6s ease-out; }
.fw-ph-door { background: rgba(255, 255, 255, 0.92); color: var(--fw-deep); }
.fw-ph-pad { position: relative; z-index: 1; display: flex; flex: 1; gap: clamp(12px, 5vw, 56px); min-height: 0;
  padding-top: 10px; }
.fw-ph-pad[data-live='false'] { opacity: 0.45; }
.fw-phone[data-screen='paused'] .fw-ph-pad { opacity: 0.55; }
.fw-ph-cluster { display: flex; flex: 1; gap: 12px; min-width: 0; }
/* Action and Jump between the arrows: as wide as their two buttons (1 + 1.25) beside one arrow each side. */
.fw-ph-cluster[data-group='middle'] { flex: 2.25; }
.fw-ph-btn { position: relative; display: flex; flex: 1; flex-direction: column; align-items: center;
  justify-content: center; gap: 4px; min-width: 0; margin: 0 0 6px; padding: 0; border: 0; border-radius: 26px;
  font: inherit; color: #fff; background: rgba(255, 255, 255, 0.14);
  box-shadow: inset 0 0 0 2px rgba(255, 255, 255, 0.3), 0 6px 0 rgba(0, 0, 0, 0.22);
  touch-action: none; transition: transform 0.06s, box-shadow 0.06s, background-color 0.06s; }
.fw-ph-btn svg { width: min(40%, 92px); height: auto; max-height: 52%; pointer-events: none; }
.fw-ph-btn span { pointer-events: none; font-size: clamp(13px, 4dvh, 20px); font-weight: 900; letter-spacing: 0.04em;
  text-transform: uppercase; }
.fw-ph-btn[data-down='true'] { transform: translateY(6px); background: rgba(255, 255, 255, 0.32);
  box-shadow: inset 0 0 0 2px rgba(255, 255, 255, 0.55), 0 0 0 rgba(0, 0, 0, 0.22); }
.fw-ph-btn[data-button='jump'] { flex: 1.25; background: rgba(255, 255, 255, 0.92); color: var(--fw-deep);
  box-shadow: 0 6px 0 rgba(0, 0, 0, 0.25); }
.fw-ph-btn[data-button='jump'][data-down='true'] { background: #fff; box-shadow: 0 0 0 rgba(0, 0, 0, 0.25); }
.fw-ph-banner { position: absolute; left: 50%; top: 52%; z-index: 2; transform: translate(-50%, -50%);
  display: flex; flex-direction: column; align-items: center; gap: 4px; max-width: 64%; padding: 12px 26px;
  border-radius: 22px; background: rgba(13, 15, 30, 0.74); text-align: center; pointer-events: none; }
.fw-ph-banner h2, .fw-ph-banner p { margin: 0; }
.fw-ph-banner h2 { font-size: clamp(18px, 6dvh, 30px); font-weight: 900; }
.fw-ph-banner p { font-size: clamp(13px, 4dvh, 19px); opacity: 0.9; }
.fw-ph-banner .fw-ph-big { font-size: clamp(48px, 24dvh, 128px); font-weight: 900; line-height: 1; opacity: 1;
  font-variant-numeric: tabular-nums; }
.fw-ph-bar { width: 100%; min-width: 140px; height: 6px; margin-top: 6px; border-radius: 3px; overflow: hidden;
  background: rgba(255, 255, 255, 0.25); }
.fw-ph-bar i { display: block; height: 100%; background: var(--fw-glow); transform-origin: left;
  animation: fw-ph-drain var(--fw-ph-respawn, 1500ms) linear forwards; }
.fw-ph-message { position: absolute; inset: 0; z-index: 3; display: flex; flex-direction: column; align-items: center;
  justify-content: center; gap: 8px; box-sizing: border-box; padding: 16px 24px; overflow-y: auto; text-align: center; }
.fw-ph-message h1, .fw-ph-message h2, .fw-ph-message p, .fw-ph-message ul { margin: 0; }
.fw-ph-message h1 { font-size: clamp(24px, 8dvh, 40px); font-weight: 900; }
.fw-ph-message h2 { font-size: clamp(18px, 5.5dvh, 28px); font-weight: 900; }
.fw-ph-message p { font-size: clamp(14px, 4.4dvh, 20px); }
.fw-ph-message .fw-ph-big { font-size: clamp(22px, 8dvh, 38px); font-weight: 900; font-variant-numeric: tabular-nums; }
.fw-ph-message .fw-ph-status { margin-top: 6px; padding: 6px 16px; border-radius: 999px;
  background: rgba(0, 0, 0, 0.24); }
.fw-ph-hero { height: clamp(64px, 26dvh, 160px); width: auto; flex: 0 0 auto;
  filter: drop-shadow(0 6px 14px rgba(0, 0, 0, 0.3)); }
.fw-ph-tip { max-width: 34em; opacity: 0.92; }
.fw-ph-rows { display: grid; grid-template-columns: auto auto; gap: 4px 18px; padding: 0; list-style: none;
  font-size: clamp(14px, 4.4dvh, 20px); font-variant-numeric: tabular-nums; }
.fw-ph-rows li { display: contents; }
.fw-ph-rows li > :first-child { text-align: left; opacity: 0.85; }
.fw-ph-rows li > :last-child { text-align: left; }
.fw-ph-rows[data-kind='times'] li > :last-child { text-align: right; }
.fw-ph-rows li[data-head='true'] > * { font-size: 0.8em; opacity: 0.7; text-transform: uppercase; }
.fw-ph-rows li[data-offline='true'] > :last-child { opacity: 0.7; }
.fw-ph-tag { margin-left: 6px; padding: 1px 8px; border-radius: 999px; background: rgba(0, 0, 0, 0.3);
  font-size: 0.75em; text-transform: uppercase; }
.fw-ph-portrait { display: none; }
.fw-ph-rotate { position: absolute; inset: 0; z-index: 4; display: none; flex-direction: column; align-items: center;
  justify-content: center; gap: 16px; padding: 24px; text-align: center; font-size: 22px;
  background: radial-gradient(130% 100% at 50% 110%, var(--fw-top), var(--fw-bottom)); }
.fw-ph-rotate-art { width: 96px; height: 96px; animation: fw-ph-turn 1.8s ease-in-out infinite; }
@media (orientation: portrait) {
  .fw-phone[data-controls='true'] .fw-ph-rotate { display: flex; }
  .fw-ph-portrait { display: block; }
}
@keyframes fw-ph-drain { from { transform: scaleX(1); } to { transform: scaleX(0); } }
@keyframes fw-ph-pop { 0% { transform: scale(1.6); } 100% { transform: scale(1); } }
@keyframes fw-ph-turn { 0%, 30% { transform: rotate(0deg); } 60%, 100% { transform: rotate(-90deg); } }
@media (prefers-reduced-motion: reduce) {
  .fw-ph-btn { transition: none; }
  .fw-ph-heart, .fw-ph-rotate-art { animation: none !important; }
}
`;

function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className = '',
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const NO_CONTEXT_MENU = (event: Event) => {
  event.preventDefault();
};

/** Mounts the phone in `element`; returns the unmount function that removes everything it created. */
export function mountFirewaterController(element: HTMLElement, context: Context): () => void {
  const doc = element.ownerDocument;
  const t: Translate = (key, params) => context.t(key, params);
  const levels = levelSetOfRoom(context.configuration);
  const { locale } = context;

  // ---------------------------------------------------------------------------------------------------------------
  // Structure.

  const style = el(doc, 'style');
  style.textContent = CSS;
  const root = el(doc, 'div', 'fw-phone');
  root.dataset.testid = 'firewater-controller';
  const watermark = el(doc, 'div');

  const hud = el(doc, 'header', 'fw-ph-hud');
  const who = el(doc, 'div', 'fw-ph-who');
  const hearts = el(doc, 'div', 'fw-ph-chip fw-ph-hearts');
  hearts.setAttribute('role', 'img');
  hearts.dataset.testid = 'firewater-hearts';
  const gems = el(doc, 'div', 'fw-ph-chip');
  gems.dataset.testid = 'firewater-gems';
  const gemsText = el(doc, 'span');
  const door = el(doc, 'div', 'fw-ph-chip fw-ph-door', t('firewater.hud.doorOpen'));
  hud.append(who, hearts, gems, door);

  const pad = el(doc, 'div', 'fw-ph-pad');
  pad.setAttribute('role', 'group');
  pad.setAttribute('aria-label', t('firewater.controls.label'));
  const zones = new Map<ButtonName, HTMLButtonElement>();
  function zone(name: ButtonName, icon: SVGSVGElement, label: boolean): HTMLButtonElement {
    const button = el(doc, 'button', 'fw-ph-btn');
    button.type = 'button';
    button.dataset.button = name;
    button.dataset.down = 'false';
    button.setAttribute('aria-label', t(CONTROL_KEYS[name]));
    button.append(icon);
    if (label) button.append(el(doc, 'span', '', t(CONTROL_KEYS[name])));
    zones.set(name, button);
    return button;
  }
  // ◀ on the left edge, ▶ on the right, Action and Jump between them: each thumb runs from its own edge and reaches
  // the middle to jump or act.
  const group = (name: 'left' | 'middle' | 'right', ...buttons: HTMLButtonElement[]) => {
    const cluster = el(doc, 'div', 'fw-ph-cluster');
    cluster.dataset.group = name;
    cluster.append(...buttons);
    return cluster;
  };
  pad.append(
    group('left', zone('left', arrowArt(doc, 'left'), false)),
    group('middle', zone('action', actionArt(doc), true), zone('jump', jumpArt(doc), true)),
    group('right', zone('right', arrowArt(doc, 'right'), false)),
  );

  const banner = el(doc, 'div', 'fw-ph-banner');
  banner.dataset.testid = 'firewater-banner';
  banner.setAttribute('aria-live', 'polite');
  const bannerBig = el(doc, 'p', 'fw-ph-big');
  const bannerTitle = el(doc, 'h2');
  const bannerBody = el(doc, 'p');
  const bannerNote = el(doc, 'p');
  const bar = el(doc, 'div', 'fw-ph-bar');
  banner.append(bannerBig, bannerTitle, bannerBody, bannerNote, bar);

  const message = el(doc, 'div', 'fw-ph-message');
  message.dataset.testid = 'firewater-message';
  message.setAttribute('aria-live', 'polite');

  const rotate = el(doc, 'div', 'fw-ph-rotate');
  rotate.dataset.testid = 'firewater-rotate';
  rotate.append(rotateArt(doc), el(doc, 'p', '', t('firewater.controller.rotate')));

  root.append(watermark, hud, pad, banner, message, rotate);
  element.append(style, root);

  // ---------------------------------------------------------------------------------------------------------------
  // Input: pointers to the button mask, sent through the input sender.

  const sender = createInputSender({
    send: (type, payload) => context.sendCommand(type, payload),
    now: () => Date.now(),
    setTimer: (run, ms) => setTimeout(run, ms),
    clearTimer: (handle) => {
      clearTimeout(handle as ReturnType<typeof setTimeout>);
    },
  });
  /** Active pointers and the zone each one presses (`null` while it rests off every zone). */
  const pointers = new Map<number, ButtonName | null>();
  let live = false;

  function paint(): void {
    const down = new Set(pointers.values());
    for (const [name, button] of zones) button.dataset.down = String(down.has(name));
  }

  function changed(): void {
    paint();
    if (live) sender.set(maskOf(pointers.values()));
  }

  function releasePointers(): void {
    for (const pointerId of pointers.keys()) {
      try {
        if (pad.hasPointerCapture(pointerId)) pad.releasePointerCapture(pointerId);
      } catch {
        // Not every environment supports capture.
      }
    }
    pointers.clear();
  }

  /** The zone under a point; `null` off every zone, `undefined` when the pad has no layout (nothing to tell). */
  function zoneAt(x: number, y: number): ButtonName | null | undefined {
    const box = pad.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return undefined;
    for (const [name, button] of zones) {
      const rect = button.getBoundingClientRect();
      if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return name;
    }
    return null;
  }

  pad.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    if (!live) return;
    const target = event.target as Node | null;
    const name = [...zones].find(([, button]) => target !== null && button.contains(target))?.[0];
    if (name === undefined) return;
    try {
      pad.setPointerCapture(event.pointerId);
    } catch {
      // Not every environment supports capture; pointerup and pointercancel still release.
    }
    pointers.set(event.pointerId, name);
    changed();
  });
  pad.addEventListener('pointermove', (event) => {
    if (!pointers.has(event.pointerId)) return;
    const name = zoneAt(event.clientX, event.clientY);
    if (name === undefined || name === pointers.get(event.pointerId)) return;
    pointers.set(event.pointerId, name);
    changed();
  });
  const release = (event: PointerEvent) => {
    if (pointers.delete(event.pointerId)) changed();
  };
  pad.addEventListener('pointerup', release);
  pad.addEventListener('lostpointercapture', release);
  // The browser took the touches over (a system gesture, a call): release everything, not only this pointer.
  pad.addEventListener('pointercancel', () => {
    releasePointers();
    changed();
  });
  pad.addEventListener('contextmenu', NO_CONTEXT_MENU);

  const onVisibility = () => {
    if (doc.visibilityState !== 'hidden') return;
    releasePointers();
    paint();
    sender.clear();
  };
  doc.addEventListener('visibilitychange', onVisibility);

  function setLive(next: boolean): void {
    if (next === live) return;
    live = next;
    // Either way the server holds no buttons now: it clears them on a new level and on a reconnection, and refuses
    // input outside countdown, playing and paused. Fingers down while the controls were off must press again.
    sender.reset();
    if (!live) {
      releasePointers();
      paint();
    }
  }

  /** The level and attempt the sender is in step with (`levelIndex:attempt`); `null` before the first state. */
  let syncedRun: string | null = null;

  /**
   * A level set up from its start (Start, Next or Restart level) releases every button on the server, possibly while
   * the controls stay live (a restart during play): forget what was sent and send the buttons still held.
   */
  function syncRun(levelIndex: number, attempt: number): void {
    const run = `${String(levelIndex)}:${String(attempt)}`;
    if (run === syncedRun) return;
    const known = syncedRun !== null;
    syncedRun = run;
    if (!known || !live) return;
    sender.reset();
    sender.set(maskOf(pointers.values()));
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Rendering.

  let role: Element | null = null;
  let shownRole: Element | null | undefined;
  let shownHearts: { count: number; max: number } | null = null;
  let shownMessage = '';
  let wasDead = false;
  let death: { cause: DeathCause; heartsLeft: number } | null = null;

  function renderRole(view: PhoneView): void {
    if (view.role === shownRole) return;
    shownRole = view.role;
    if (view.role === null) {
      delete root.dataset.element;
      watermark.replaceChildren();
      who.replaceChildren();
      gems.replaceChildren(gemsText);
      return;
    }
    root.dataset.element = view.role;
    watermark.replaceChildren(
      characterArt(doc, view.role, { face: false, className: 'fw-ph-shape' }),
    );
    who.replaceChildren(
      characterArt(doc, view.role, { face: true }),
      el(doc, 'span', '', t(ROLE_NAME_KEYS[view.role])),
    );
    gems.replaceChildren(gemArt(doc, view.role), gemsText);
  }

  function renderHud(view: PhoneView): void {
    if (shownHearts?.count !== view.hearts || shownHearts.max !== view.maxHearts) {
      const lost = shownHearts !== null && view.hearts < shownHearts.count;
      shownHearts = { count: view.hearts, max: view.maxHearts };
      hearts.setAttribute('aria-label', t('firewater.hud.hearts', { count: view.hearts }));
      hearts.replaceChildren(
        ...Array.from({ length: view.maxHearts }, (_, index) => {
          const heart = heartArt(doc, index < view.hearts);
          if (lost && index === view.hearts) heart.dataset.lostNow = 'true';
          return heart;
        }),
      );
    }
    gemsText.textContent = t('firewater.hud.gems', {
      collected: view.gems.collected,
      total: view.gems.total,
    });
    door.hidden = !view.doorOpen;
  }

  function showBanner(
    big: string | null,
    title: string,
    body: string | null,
    note: string | null,
  ): void {
    banner.hidden = false;
    bannerBig.hidden = big === null;
    bannerBig.textContent = big ?? '';
    bannerTitle.textContent = title;
    bannerBody.hidden = body === null;
    bannerBody.textContent = body ?? '';
    bannerNote.hidden = note === null;
    bannerNote.textContent = note ?? '';
  }

  function renderBanner(view: PhoneView): void {
    bar.hidden = true;
    if (view.screen === 'countdown') {
      const seconds = view.countdown ?? 0;
      showBanner(
        seconds > 0 ? formatNumber(locale, seconds) : t('firewater.countdown.go'),
        t('firewater.countdown.getReady'),
        null,
        null,
      );
    } else if (view.screen === 'paused') {
      showBanner(
        null,
        view.pausedByHost
          ? t('firewater.pause.byHost')
          : view.waitingFor === null
            ? t('firewater.pause.title')
            : t('firewater.pause.waitingFor', { nickname: view.waitingFor }),
        t(view.pausedByHost ? 'firewater.pause.hostBody' : 'firewater.pause.body'),
        null,
      );
    } else if (view.dead) {
      const cause = death !== null && death.heartsLeft === view.hearts ? death.cause : null;
      showBanner(
        null,
        t('firewater.controller.respawning'),
        t('firewater.controller.lostHeart'),
        cause === null ? null : t(DEATH_CAUSE_KEYS[cause]),
      );
      bar.hidden = false;
    } else {
      banner.hidden = true;
    }
    if (view.dead && !wasDead) {
      // A fresh bar restarts the drain animation for this death.
      const fill = el(doc, 'i');
      bar.style.setProperty('--fw-ph-respawn', `${String(view.respawnMs || DEFAULT_RESPAWN_MS)}ms`);
      bar.replaceChildren(fill);
    }
    if (!view.dead && wasDead) death = null;
    wasDead = view.dead;
  }

  /** A two-column list: a name and its value, with an optional status tag after the value. */
  function rows(entries: readonly Row[], kind?: 'times'): HTMLUListElement {
    const list = el(doc, 'ul', 'fw-ph-rows');
    if (kind) list.dataset.kind = kind;
    for (const entry of entries) {
      const item = el(doc, 'li');
      if (entry.head) item.dataset.head = 'true';
      const value = el(doc, 'span', '', entry.value);
      if (entry.tag !== undefined) {
        item.dataset.offline = 'true';
        value.append(' ', el(doc, 'small', 'fw-ph-tag', entry.tag));
      }
      item.append(el(doc, 'span', '', entry.name), value);
      list.append(item);
    }
    return list;
  }

  function messageContent(view: PhoneView): Node[] {
    const status = (key: FirewaterKey) => el(doc, 'p', 'fw-ph-status', t(key));
    const hero = (): Node[] =>
      view.role === null
        ? []
        : [characterArt(doc, view.role, { face: true, className: 'fw-ph-hero' })];
    switch (view.screen) {
      case 'connecting':
        return [el(doc, 'h1', '', t('firewater.controller.connecting'))];
      case 'host':
        return [
          el(doc, 'h1', '', t('firewater.controller.hostTitle')),
          el(doc, 'p', 'fw-ph-tip', t('firewater.controller.hostBody')),
        ];
      case 'noRole':
        return [el(doc, 'h2', '', t('firewater.controller.noRole'))];
      case 'lobby': {
        if (view.role === null) return [];
        return [
          ...hero(),
          el(doc, 'h1', '', t(YOU_ARE_KEYS[view.role])),
          el(doc, 'p', 'fw-ph-tip', t(ROLE_TIP_KEYS[view.role])),
          rows(
            view.slots.map((slot) => ({
              name: t(ROLE_NAME_KEYS[slot.element]),
              value: slot.nickname ?? t('firewater.lobby.waitingForPlayer'),
              ...(slot.nickname !== null && !slot.online
                ? { tag: t('firewater.lobby.offline') }
                : {}),
            })),
          ),
          el(doc, 'p', '', levelTitle(t, levels, view.levelIndex)),
          status(
            view.bothReady ? 'firewater.lobby.waitingForHost' : 'firewater.lobby.waitingForPartner',
          ),
          el(doc, 'p', 'fw-ph-portrait', t('firewater.controller.rotate')),
        ];
      }
      case 'cleared':
        return [
          ...hero(),
          el(doc, 'h1', '', t('firewater.summary.clearedTitle')),
          el(doc, 'p', '', levelTitle(t, levels, view.levelIndex)),
          el(
            doc,
            'p',
            'fw-ph-big',
            t('firewater.summary.levelTime', {
              time: clockText(t, locale, view.outcome?.timeMs ?? 0, 'down'),
            }),
          ),
          rows(
            ELEMENTS.map((element) => ({
              name: t(ROLE_NAME_KEYS[element]),
              value: t('firewater.summary.heartsLeft', { count: view.heartsLeft[element] }),
            })),
          ),
          status('firewater.summary.waitingNext'),
        ];
      case 'failed':
        return [
          el(doc, 'h1', '', t('firewater.summary.failedTitle')),
          el(
            doc,
            'p',
            'fw-ph-big',
            view.outcome?.reason
              ? t(FAIL_REASON_KEYS[view.outcome.reason])
              : t('firewater.summary.failedTitle'),
          ),
          el(doc, 'p', '', levelTitle(t, levels, view.levelIndex)),
          el(
            doc,
            'p',
            '',
            t('firewater.summary.timePlayed', {
              time: clockText(t, locale, view.outcome?.timeMs ?? 0, 'down'),
            }),
          ),
          status('firewater.summary.waitingRestart'),
        ];
      case 'finished':
        return [
          el(doc, 'h1', '', finishedTitle(t, levels, view.clears)),
          el(doc, 'h2', '', t('firewater.summary.finalTitle')),
          rows(
            [
              {
                name: t('firewater.summary.levelColumn'),
                value: t('firewater.summary.timeColumn'),
                head: true,
              },
              ...[...view.clears]
                .sort((a, b) => a.levelIndex - b.levelIndex)
                .map((clear) => ({
                  name: levelTitle(t, levels, clear.levelIndex),
                  value: clockText(t, locale, clear.timeMs, 'down'),
                })),
            ],
            'times',
          ),
          el(
            doc,
            'p',
            'fw-ph-big',
            t('firewater.summary.totalTime', {
              time: clockText(t, locale, totalClearTimeMs(view.clears), 'down'),
            }),
          ),
          el(doc, 'p', '', t('firewater.summary.thanks')),
        ];
      case 'countdown':
      case 'playing':
      case 'paused':
        return [];
    }
  }

  function renderMessage(view: PhoneView): void {
    const key = JSON.stringify([
      view.screen,
      view.role,
      view.levelIndex,
      view.bothReady,
      view.slots,
      view.outcome,
      view.heartsLeft,
      view.clears,
    ]);
    if (key === shownMessage) return;
    shownMessage = key;
    message.replaceChildren(...messageContent(view));
  }

  function render(): void {
    const view = phoneViewOf(context.getSnapshot(), context.viewer, context.configuration);
    role = view.role;
    const controls = view.role !== null && INPUT_PHASES.has(view.screen);
    root.dataset.screen = view.screen;
    root.dataset.controls = String(controls);
    setLive(view.controlsLive);
    syncRun(view.levelIndex, view.attempt);
    pad.dataset.live = String(view.controlsLive);
    renderRole(view);
    hud.hidden = !controls;
    pad.hidden = !controls;
    message.hidden = controls;
    if (controls) renderHud(view);
    renderBanner(view);
    renderMessage(view);
  }

  function vibrate(pattern: number[]): void {
    const nav = doc.defaultView?.navigator;
    if (!nav || !('vibrate' in nav)) return;
    try {
      nav.vibrate(pattern);
    } catch {
      // Some browsers refuse vibration without a recent user gesture.
    }
  }

  const onEvent = (event: ExperienceEvent) => {
    if (event.type === FIREWATER_EVENTS.levelStarted) {
      // It may arrive before the state of the new attempt: resend the held buttons now.
      const started = levelStartedPayloadSchema.safeParse(event.payload);
      if (started.success) syncRun(started.data.levelIndex, started.data.attempt);
      return;
    }
    if (event.type !== FIREWATER_EVENTS.playerDied) return;
    const died = playerDiedPayloadSchema.safeParse(event.payload);
    if (!died.success || role === null || died.data.element !== role) return;
    death = { cause: died.data.cause, heartsLeft: died.data.heartsLeft };
    vibrate(DEATH_VIBRATION);
    render();
  };

  render();
  const unsubscribe = context.subscribe(render);
  const offEvent = context.onEvent(onEvent);

  return () => {
    unsubscribe();
    offEvent();
    doc.removeEventListener('visibilitychange', onVisibility);
    releasePointers();
    sender.dispose();
    style.remove();
    root.remove();
  };
}
