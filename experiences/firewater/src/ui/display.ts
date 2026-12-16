// `display` entrypoint (docs/experience-sdk.md §10.1, ADR-0009): the big screen (GDD §7, §8, §12). One canvas draws
// the whole level, the HUD and the overlays from the published state, interpolated about 80 ms in the past; it decides
// nothing. The join QR Code from `context.join` is an SVG placed over the slot the scene keeps for it: large in the
// lobby, small in a corner during play. Events only add effects. A visually hidden copy of the key texts (level,
// phase, seats, summary) serves assistive technology and end-to-end tests. Every string goes through `context.t()`.
// It is the only screen with sound: music by phase, and effects from the events and the drawn frames. Two buttons in
// the bottom-left corner, on the stone border, turn each on (browsers wait for a click) and off; the browser keeps
// which are off.
import {
  createJoinQr,
  type ExperienceEvent,
  type ExperienceUiContext,
  type MountExperienceUi,
} from '@vuoo/experience-sdk/client';

import { FAIL_REASON_KEYS, ROLE_NAME_KEYS, type FirewaterKey } from '../catalogs.js';
import {
  DEFAULT_HEARTS,
  doorOpenedPayloadSchema,
  ELEMENTS,
  FIREWATER_EVENTS,
  firewaterPublicStateSchema,
  gemCollectedPayloadSchema,
  playerDiedPayloadSchema,
  type FirewaterPublicState,
} from '../contracts.js';
import { levelSetOfRoom } from '../rules/levels/index.js';
import { totalClearTimeMs } from '../rules/state.js';
import { hashString } from './art-shapes.js';
import { createCanvas2dRenderer } from './canvas2d-renderer.js';
import { createStateBuffer, RENDER_DELAY_MS } from './interpolation.js';
import { fitSpace, type Renderer } from './renderer.js';
import {
  buildScene,
  EFFECT_MS,
  framedBox,
  framedSize,
  LOBBY_QR,
  MINI_QR,
  SCREEN_FRAME,
  staticLayers,
  type Box,
  type SceneEffect,
  type StaticLayers,
  type TextKit,
} from './scene.js';
import {
  createWebAudioSoundBoard,
  SOUND_CHANNELS,
  type SoundBoard,
  type SoundChannel,
} from './sound-board.js';
import { createSoundDirector, musicFor } from './sound-cues.js';
import { clockText, finishedTitle, levelTitle } from './text.js';

type Context = ExperienceUiContext<FirewaterPublicState>;

const CSS = `
.fw-display { position: absolute; inset: 0; overflow: hidden; background: #090c1d; }
.fw-display .fw-canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.fw-display [hidden] { display: none !important; }
.fw-stage { position: absolute; left: 0; top: 0; width: 100%; height: 100%; pointer-events: none; }
.fw-join { position: absolute; background: #fff; border-radius: 3%; overflow: hidden; }
.fw-join svg { display: block; width: 100%; height: 100%; }
.fw-sr { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; border: 0; overflow: hidden;
  clip-path: inset(50%); white-space: nowrap; }
.fw-sounds { position: absolute; left: calc(var(--fw-tile) * 0.15); bottom: calc(var(--fw-tile) * 0.12);
  height: calc(var(--fw-tile) * 0.76); display: flex; gap: calc(var(--fw-tile) * 0.2); }
.fw-sound { height: 100%; display: flex; align-items: center; gap: 0.4em; padding: 0 0.7em;
  border: 2px solid rgba(255,255,255,0.28); border-radius: 999px; background: rgba(12,16,40,0.86); color: #f4f6ff;
  font: 700 calc(var(--fw-tile) * 0.36) / 1 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  white-space: nowrap; cursor: pointer; pointer-events: auto; opacity: 0.7; }
.fw-sound:hover, .fw-sound:focus-visible { opacity: 1; }
.fw-sound[data-status='blocked'] { opacity: 1; border-color: #ffd166; color: #ffd166; }
.fw-sound-icon { position: relative; }
.fw-sound[data-status='muted'] .fw-sound-icon { opacity: 0.6; }
.fw-sound[data-channel='music'][data-status='muted'] .fw-sound-icon::after { content: ''; position: absolute;
  left: -10%; right: -10%; top: 50%; border-top: 0.14em solid #ff6b6b; transform: rotate(-40deg); }
`;

/** Each sound button's symbol, on and off (the music's is struck through off). Its label goes through the catalogs. */
const SOUND_ICONS: Readonly<Record<SoundChannel, { on: string; off: string }>> = {
  music: { on: '🎵', off: '🎵' },
  effects: { on: '🔊', off: '🔇' },
};

const SOUND_LABELS: Readonly<
  Record<SoundChannel, { blocked: FirewaterKey; mute: FirewaterKey; unmute: FirewaterKey }>
> = {
  music: {
    blocked: 'firewater.display.musicBlocked',
    mute: 'firewater.display.musicMute',
    unmute: 'firewater.display.musicUnmute',
  },
  effects: {
    blocked: 'firewater.display.effectsBlocked',
    mute: 'firewater.display.effectsMute',
    unmute: 'firewater.display.effectsUnmute',
  },
};

/** The local storage key of the sound buttons: the channels turned off, as a JSON array. */
export const SOUND_OFF_KEY = 'firewater.soundOff';

/** The channels turned off on this browser; none when there is no storage or it holds something else. */
function readSoundOff(win: Window): SoundChannel[] {
  try {
    const saved: unknown = JSON.parse(win.localStorage.getItem(SOUND_OFF_KEY) ?? '[]');
    return SOUND_CHANNELS.filter((channel) => Array.isArray(saved) && saved.includes(channel));
  } catch {
    return [];
  }
}

function writeSoundOff(win: Window, off: readonly SoundChannel[]): void {
  try {
    win.localStorage.setItem(SOUND_OFF_KEY, JSON.stringify(off));
  } catch {
    // No storage: the choice holds until the page closes.
  }
}

export interface DisplayOptions {
  /** The renderer; tests pass a fake. Default: the 2D canvas. */
  readonly createRenderer?: (doc: Document) => Renderer;
  /** Monotonic local clock in ms. Default: `performance.now`. */
  readonly now?: () => number;
  /** The sound; tests pass a fake. Default: Web Audio, silent where the browser has none. */
  readonly createSound?: (win: (Window & typeof globalThis) | null) => SoundBoard;
}

function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className = '',
  content?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (className !== '') node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

/** The virtual space of the big screen: the level in its frame of wall, in tiles. */
const SCREEN = framedSize(SCREEN_FRAME);

/** Positions `node` over `box` (tiles of the level) inside the stage, which covers exactly the virtual space. */
function place(node: HTMLElement, levelBox: Box): void {
  const box = framedBox(levelBox, SCREEN_FRAME);
  node.style.left = `${(box.x / SCREEN.width) * 100}%`;
  node.style.top = `${(box.y / SCREEN.height) * 100}%`;
  node.style.width = `${(box.w / SCREEN.width) * 100}%`;
  node.style.height = `${(box.h / SCREEN.height) * 100}%`;
}

/** Texts of the visually hidden status, from the newest state. */
function statusTexts(kit: TextKit, state: FirewaterPublicState): { phase: string; detail: string } {
  const { t } = kit;
  switch (state.phase) {
    case 'lobby':
      return {
        phase: ELEMENTS.every((element) => state.roles[element]?.online === true)
          ? t('firewater.lobby.waitingForHost')
          : t('firewater.lobby.waitingForPlayer'),
        detail: '',
      };
    case 'countdown':
      return { phase: t('firewater.countdown.getReady'), detail: '' };
    case 'playing':
      return {
        phase: t('firewater.hud.timeLeft', {
          time: clockText(kit.t, kit.locale, state.clockMs, 'up'),
        }),
        detail: '',
      };
    case 'paused': {
      const seat = ELEMENTS.map((element) => state.roles[element]).find(
        (role) => role !== null && role.participantId === state.waitingFor,
      );
      return {
        phase: state.pausedByHost
          ? t('firewater.pause.byHost')
          : seat
            ? t('firewater.pause.waitingFor', { nickname: seat.nickname })
            : t('firewater.pause.title'),
        detail: '',
      };
    }
    case 'cleared':
      return {
        phase: t('firewater.summary.clearedTitle'),
        detail: t('firewater.summary.levelTime', {
          time: clockText(kit.t, kit.locale, state.outcome?.timeMs ?? 0, 'down'),
        }),
      };
    case 'failed':
      return {
        phase: t('firewater.summary.failedTitle'),
        detail: t(FAIL_REASON_KEYS[state.outcome?.reason ?? 'time']),
      };
    case 'finished':
      return {
        phase: finishedTitle(t, kit.levels, state.clears),
        detail: t('firewater.summary.totalTime', {
          time: clockText(kit.t, kit.locale, totalClearTimeMs(state.clears), 'down'),
        }),
      };
  }
}

/** Mounts the big screen in `element`; returns the unmount function, which removes everything it created. */
export function mountFirewaterDisplay(
  element: HTMLElement,
  context: Context,
  options: DisplayOptions = {},
): () => void {
  const doc = element.ownerDocument;
  const win = doc.defaultView ?? window;
  const now = options.now ?? (() => performance.now());
  const levels = levelSetOfRoom(context.configuration);
  const kit: TextKit = {
    t: (key, params) => context.t(key, params),
    locale: context.locale,
    levels,
  };
  const { t } = kit;
  const join = context.join ?? null;

  const style = el(doc, 'style');
  style.textContent = CSS;
  const root = el(doc, 'div', 'fw-display');
  root.dataset.testid = 'firewater-display';
  element.append(style, root);
  const renderer = (options.createRenderer ?? createCanvas2dRenderer)(doc);
  renderer.mount(root);

  // The stage covers exactly the letterboxed virtual space, so the QR Codes land on the slots the scene keeps.
  const stage = el(doc, 'div', 'fw-stage');
  const bigJoin = el(doc, 'div', 'fw-join');
  bigJoin.dataset.testid = 'firewater-join';
  bigJoin.dataset.size = 'large';
  const miniJoin = el(doc, 'div', 'fw-join');
  miniJoin.dataset.testid = 'firewater-join-mini';
  miniJoin.dataset.size = 'small';
  place(bigJoin, LOBBY_QR);
  place(miniJoin, MINI_QR);
  if (join) {
    const label = t('firewater.display.joinQrLabel', { url: join.url });
    bigJoin.append(createJoinQr(doc, join.url, label));
    miniJoin.append(createJoinQr(doc, join.url, label));
  }
  bigJoin.hidden = join === null;
  miniJoin.hidden = true;
  // On the stone border at the bottom-left, which every level keeps solid: they never cover the play.
  const soundButtons = el(doc, 'div', 'fw-sounds');
  const soundButton: Record<SoundChannel, HTMLButtonElement> = {
    music: el(doc, 'button', 'fw-sound'),
    effects: el(doc, 'button', 'fw-sound'),
  };
  for (const channel of SOUND_CHANNELS) {
    const button = soundButton[channel];
    button.type = 'button';
    button.dataset.testid = `firewater-sound-${channel}`;
    button.dataset.channel = channel;
    soundButtons.append(button);
  }
  stage.append(bigJoin, miniJoin, soundButtons);

  const status = el(doc, 'div', 'fw-sr');
  status.dataset.testid = 'firewater-status';
  const statusLevel = el(doc, 'h2');
  statusLevel.dataset.testid = 'firewater-level';
  const statusPhase = el(doc, 'p');
  statusPhase.dataset.testid = 'firewater-phase';
  const statusDetail = el(doc, 'p');
  statusDetail.dataset.testid = 'firewater-summary';
  const statusSlots = el(doc, 'ul');
  status.append(statusLevel, statusPhase, statusDetail, statusSlots);
  root.append(stage, status);

  const sound = (options.createSound ?? createWebAudioSoundBoard)(win);
  const director = createSoundDirector(levels);
  for (const channel of readSoundOff(win)) sound.mute(channel);
  function renderSound(): void {
    soundButtons.hidden = SOUND_CHANNELS.every(
      (channel) => sound.status(channel) === 'unavailable',
    );
    for (const channel of SOUND_CHANNELS) {
      const button = soundButton[channel];
      const status = sound.status(channel);
      button.dataset.status = status;
      const labels = SOUND_LABELS[channel];
      const label = t(
        status === 'on' ? labels.mute : status === 'muted' ? labels.unmute : labels.blocked,
      );
      button.title = label;
      button.setAttribute('aria-label', label);
      button.setAttribute('aria-pressed', String(status === 'on'));
      // Only the symbol once the sound works; while blocked, say what to do.
      const icon = el(
        doc,
        'span',
        'fw-sound-icon',
        SOUND_ICONS[channel][status === 'on' ? 'on' : 'off'],
      );
      button.replaceChildren(icon);
      if (status === 'blocked') button.append(el(doc, 'span', '', label));
    }
  }
  for (const channel of SOUND_CHANNELS) {
    soundButton[channel].addEventListener('click', () => {
      if (sound.status(channel) === 'on') sound.mute(channel);
      else sound.enable(channel);
      writeSoundOff(
        win,
        SOUND_CHANNELS.filter((each) => sound.status(each) === 'muted'),
      );
    });
  }
  // Any gesture on the page lifts the browser's block, but never turns a channel on or off: the buttons do.
  const onGesture = (event: Event) => {
    if (event.target instanceof Node && soundButtons.contains(event.target)) return;
    if (SOUND_CHANNELS.some((channel) => sound.status(channel) === 'blocked')) sound.unlock();
  };
  doc.addEventListener('pointerdown', onGesture);
  doc.addEventListener('keydown', onGesture);
  const offSound = sound.onChange(renderSound);
  renderSound();

  const buffer = createStateBuffer();
  let effects: SceneEffect[] = [];
  let latest: FirewaterPublicState | null = null;
  let lastPublic: unknown;
  let statusKey = '';
  let statics: StaticLayers | null = null;
  let staticsIndex: number | null = null;

  function renderStatus(state: FirewaterPublicState): void {
    const texts = statusTexts(kit, state);
    const key = JSON.stringify([state.levelIndex, state.roles, texts]);
    if (key === statusKey) return;
    statusKey = key;
    statusLevel.textContent = levelTitle(kit.t, levels, state.levelIndex);
    statusPhase.dataset.phase = state.phase;
    statusPhase.textContent = texts.phase;
    statusDetail.textContent = texts.detail;
    statusDetail.hidden = texts.detail === '';
    statusSlots.replaceChildren(
      ...ELEMENTS.map((role) => {
        const seat = state.roles[role];
        const slot = el(doc, 'li');
        slot.dataset.element = role;
        slot.dataset.online = String(seat?.online ?? false);
        slot.append(
          el(doc, 'b', '', t(ROLE_NAME_KEYS[role])),
          el(doc, 'span', '', seat ? seat.nickname : t('firewater.lobby.waitingForPlayer')),
        );
        if (seat && !seat.online) slot.append(el(doc, 'span', '', t('firewater.lobby.offline')));
        return slot;
      }),
    );
  }

  /** Levers have no event: a toggle is seen between two states of the same attempt. */
  function leverEffects(
    before: FirewaterPublicState,
    after: FirewaterPublicState,
    at: number,
  ): void {
    if (before.levelIndex !== after.levelIndex || before.attempt !== after.attempt) return;
    levels[after.levelIndex]?.devices.forEach((device, index) => {
      const on = after.devices[index] ?? false;
      if (device.kind !== 'lever' || (before.devices[index] ?? false) === on) return;
      effects.push({
        kind: 'lever',
        deviceIndex: index,
        on,
        startMs: at + RENDER_DELAY_MS,
        seed: after.tick ^ index,
      });
    });
  }

  function readSnapshot(): void {
    const snapshot = context.getSnapshot();
    if (snapshot.publicState === lastPublic) return;
    lastPublic = snapshot.publicState;
    const parsed = firewaterPublicStateSchema.safeParse(snapshot.publicState);
    if (!parsed.success) return;
    const state = parsed.data;
    const at = now();
    if (latest) leverEffects(latest, state, at);
    latest = state;
    buffer.push(state, at);
    sound.setMusic(musicFor(state.phase));
    const inLobby = state.phase === 'lobby';
    bigJoin.hidden = join === null || !inLobby;
    miniJoin.hidden = join === null || inLobby;
    renderStatus(state);
  }

  function onEvent(event: ExperienceEvent): void {
    // Effects and their sounds start when the delayed drawing reaches the moment they happened.
    for (const cue of director.event(event)) sound.play(cue, RENDER_DELAY_MS);
    const startMs = now() + RENDER_DELAY_MS;
    const seed = hashString(event.eventId);
    switch (event.type) {
      case FIREWATER_EVENTS.levelStarted:
        effects = [];
        return;
      case FIREWATER_EVENTS.playerDied: {
        const payload = playerDiedPayloadSchema.safeParse(event.payload);
        if (payload.success) {
          const { element: who, cause } = payload.data;
          effects.push({ kind: 'death', element: who, cause, startMs, seed });
        }
        return;
      }
      case FIREWATER_EVENTS.gemCollected: {
        const payload = gemCollectedPayloadSchema.safeParse(event.payload);
        if (payload.success) {
          const { element: who, gemIndex } = payload.data;
          effects.push({ kind: 'gem', element: who, gemIndex, startMs, seed });
        }
        return;
      }
      case FIREWATER_EVENTS.doorOpened: {
        const payload = doorOpenedPayloadSchema.safeParse(event.payload);
        if (payload.success)
          effects.push({ kind: 'door', element: payload.data.element, startMs, seed });
        return;
      }
      default:
        return;
    }
  }

  let stageWidth = -1;
  let stageHeight = -1;
  function placeStage(): void {
    const width = root.clientWidth;
    const height = root.clientHeight;
    if (width === stageWidth && height === stageHeight) return;
    stageWidth = width;
    stageHeight = height;
    const fit = fitSpace(width, height, SCREEN.width, SCREEN.height);
    stage.style.left = `${fit.offsetX}px`;
    stage.style.top = `${fit.offsetY}px`;
    stage.style.width = `${SCREEN.width * fit.scale}px`;
    stage.style.height = `${SCREEN.height * fit.scale}px`;
    stage.style.setProperty('--fw-tile', `${fit.scale}px`);
  }

  function draw(): void {
    readSnapshot();
    placeStage();
    const time = now();
    effects = effects.filter((effect) => time - effect.startMs < EFFECT_MS[effect.kind]);
    const view = buffer.sample(time);
    for (const cue of director.frame(view, time)) sound.play(cue);
    const levelIndex = view?.levelIndex ?? null;
    if (levelIndex !== staticsIndex) {
      staticsIndex = levelIndex;
      const level = levelIndex === null ? undefined : levels[levelIndex];
      statics = level ? staticLayers(level, SCREEN_FRAME) : null;
    }
    const maxHearts = Math.max(
      view?.maxHearts ?? DEFAULT_HEARTS,
      view?.characters.fire.hearts ?? 0,
      view?.characters.water.hearts ?? 0,
    );
    renderer.draw(
      buildScene(statics, {
        view,
        timeMs: time,
        effects,
        kit,
        maxHearts,
        join,
        miniQr: join !== null && latest !== null && latest.phase !== 'lobby',
        frame: SCREEN_FRAME,
      }),
    );
  }

  let running = true;
  let frameId = 0;
  function loop(): void {
    if (!running) return;
    draw();
    frameId = win.requestAnimationFrame(loop);
  }
  const onResize = () => {
    renderer.resize();
    stageWidth = -1;
    placeStage();
  };
  win.addEventListener('resize', onResize);
  const unsubscribe = context.subscribe(readSnapshot);
  const unlisten = context.onEvent(onEvent);
  readSnapshot();
  draw();
  frameId = win.requestAnimationFrame(loop);

  return () => {
    running = false;
    win.cancelAnimationFrame(frameId);
    win.removeEventListener('resize', onResize);
    unsubscribe();
    unlisten();
    offSound();
    doc.removeEventListener('pointerdown', onGesture);
    doc.removeEventListener('keydown', onGesture);
    sound.destroy();
    renderer.destroy();
    style.remove();
    root.remove();
  };
}

export const mount: MountExperienceUi = (element, context) =>
  mountFirewaterDisplay(element, context as Context);

export { catalogs } from '../catalogs.js';
