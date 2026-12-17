// HUD and overlays of the big screen (GDD §7, §8), drawn on the canvas like the level: the timer bar and the two
// player panels at the top; the lobby with the join QR Code slot and the role slots; the 3-2-1, "Go!", the pause and
// the level and final summaries. Every string comes from `t()` through `TextKit`. The scene cannot measure text, so
// boxes have fixed sizes, lines are wrapped on an estimated width and the renderer squeezes a line to `maxWidth`.
import { formatNumber, type Locale } from '@vuoo/i18n';

import { FAIL_REASON_KEYS, ROLE_NAME_KEYS } from '../catalogs.js';
import { ELEMENTS, GRID_W, TICKS_PER_SECOND, type Element } from '../contracts.js';
import { gemTotals, type Level } from '../rules/level.js';
import { totalClearTimeMs } from '../rules/state.js';
import { elementIcon } from './art-characters.js';
import {
  circle,
  clamp,
  easeOut,
  group,
  heart,
  line,
  linear,
  PALETTE,
  rect,
  sparkle,
  text,
  withAlpha,
  type Shape,
  type TextStyle,
} from './art-shapes.js';
import { framedSize, gemFigure, type Frame } from './art-world.js';
import type { ViewState } from './interpolation.js';
import { clockText, finishedTitle, levelTitle, type Translate } from './text.js';

export type { Translate } from './text.js';

/** The room's translator and locale (ADR-0011). */
export interface TextKit {
  readonly t: Translate;
  readonly locale: Locale;
  /** The room's levels (`levelSetOfRoom`), for their titles. */
  readonly levels: readonly Level[];
}

export interface JoinInfo {
  readonly url: string;
  readonly publicCode: string;
}

/** A box in tiles. */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** Where the large join QR Code goes in the lobby (the display places the SVG over it). */
export const LOBBY_QR: Box = { x: 5.6, y: 4.2, w: 8, h: 8 };
/** Where the small join QR Code goes during play: the bottom-right corner, over the outer wall. */
export const MINI_QR: Box = { x: 30.05, y: 16.05, w: 1.85, h: 1.85 };

/** A box in the level's space, moved to where it is with the level in its frame. */
export function framedBox(box: Box, frame: Frame): Box {
  return { x: box.x + frame.side, y: box.y + frame.top, w: box.w, h: box.h };
}

// ---------------------------------------------------------------------------------------------------------------
// Text.

/** The seated player's nickname, or the role name for a seat without one. */
function seatName(kit: TextKit, view: ViewState, element: Element): string {
  const nickname = view.roles[element]?.nickname ?? '';
  return nickname === '' ? kit.t(ROLE_NAME_KEYS[element]) : nickname;
}

/** Average advance of a bold sans-serif glyph, in font sizes: enough to wrap a line before it overflows. */
const CHAR_WIDTH = 0.54;

/** Splits `value` into at most `maxLines` lines of about `maxWidth` tiles at `size`. */
export function wrapLines(value: string, size: number, maxWidth: number, maxLines = 3): string[] {
  const words = value.split(/\s+/).filter((word) => word !== '');
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const next = current === '' ? word : `${current} ${word}`;
    if (current !== '' && next.length * size * CHAR_WIDTH > maxWidth) {
      lines.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current !== '') lines.push(current);
  if (lines.length > maxLines) {
    return [...lines.slice(0, maxLines - 1), lines.slice(maxLines - 1).join(' ')];
  }
  return lines;
}

/** How far the renderer may squeeze a line to `maxWidth` and still read well. */
const MAX_SQUEEZE = 1.2;

/** `value` on one line of about `maxWidth` tiles at `size`, cut short with "…" when it would be squeezed too far. */
export function fitLine(value: string, size: number, maxWidth: number): string {
  const chars = Math.floor((maxWidth * MAX_SQUEEZE) / (size * CHAR_WIDTH));
  return value.length <= chars ? value : `${value.slice(0, Math.max(chars - 1, 1)).trimEnd()}…`;
}

/** Wrapped text centred vertically on `y`. */
function paragraph(
  x: number,
  y: number,
  value: string,
  style: TextStyle & { readonly maxWidth: number },
): Shape[] {
  const lines = wrapLines(value, style.size, style.maxWidth);
  const step = style.size * 1.3;
  const top = y - (step * (lines.length - 1)) / 2;
  return lines.map((content, index) => text(x, top + index * step, content, style));
}

const outlined = { color: PALETTE.ui.outline, width: 0.14 } as const;

// ---------------------------------------------------------------------------------------------------------------
// HUD.

export interface HudInput {
  readonly view: ViewState;
  readonly level: Level | null;
  readonly kit: TextKit;
  readonly maxHearts: number;
  readonly timeMs: number;
  /** The small join QR Code is shown (its frame is drawn under the SVG). */
  readonly miniQr: boolean;
  /** The level's frame: the HUD is drawn over the frame's top rows and the level's top row of wall. */
  readonly frame: Frame;
}

/**
 * The level's title and the timer share the pill in the middle, the player panels are half a tile from it on each
 * side. In the big screen's frame that keeps the panels clear of the top corners, where the creator's screen puts
 * its back, Game controls and full-screen buttons (up to 46 px from the edge), from a 1280 px-wide screen up.
 */
const TIMER_W = 10.4;
const LEVEL_TITLE_W = 5;
const LEVEL_TITLE_SIZE = 0.46;
const PANEL_W = 9;
const PANEL_GAP = 0.5;
/** The height of the HUD's pills. */
const HUD_H = 1.04;

/** Where the HUD goes: its pills centred on `y`, the timer from `timerX`, in the space of the level in its frame. */
interface HudLayout {
  readonly y: number;
  readonly timerX: number;
}

function hudLayout(frame: Frame): HudLayout {
  return { y: (frame.top + 1) / 2, timerX: (framedSize(frame).width - TIMER_W) / 2 };
}
/** Seconds left from which the timer turns red and pulses. */
const LOW_TIME_S = 20;

/** The level being played, then the timer: a stopwatch, the bar of the time left and the seconds. */
function timer({ view, kit, timeMs }: HudInput, layout: HudLayout): Shape {
  const fraction = view.timeLimitMs > 0 ? clamp(view.clockMs / view.timeLimitMs, 0, 1) : 0;
  const low = Math.ceil(view.clockMs / 1000) <= LOW_TIME_S;
  const pulse = low ? 0.7 + 0.3 * Math.sin((timeMs / 1000) * 8) : 1;
  const [from, to] = low ? PALETTE.ui.timerLow : PALETTE.ui.timer;
  const watchX = 0.4 + LEVEL_TITLE_W + 0.65;
  const barX = watchX + 0.55;
  const barW = TIMER_W - 2.05 - barX;
  const hand = Math.PI * 2 * (1 - fraction);
  const title = levelTitle(kit.t, kit.levels, view.levelIndex);
  const children: Shape[] = [
    rect(0, -HUD_H / 2, TIMER_W, HUD_H, {
      r: HUD_H / 2,
      fill: PALETTE.ui.panel,
      stroke: { color: PALETTE.ui.line, width: 0.04 },
    }),
    text(0.4, 0, fitLine(title, LEVEL_TITLE_SIZE, LEVEL_TITLE_W), {
      size: LEVEL_TITLE_SIZE,
      weight: 700,
      fill: PALETTE.ui.text,
      align: 'left',
      maxWidth: LEVEL_TITLE_W,
      tag: 'hud:level',
    }),
    line([watchX - 0.52, -0.32, watchX - 0.52, 0.32], { color: PALETTE.ui.line, width: 0.04 }),
    // Stopwatch: a dial, a crown and a hand that sweeps as the time runs out.
    rect(watchX - 0.09, -0.48, 0.18, 0.13, { r: 0.03, fill: PALETTE.ui.text }),
    circle(watchX, 0.05, 0.34, {
      fill: 'rgba(255,255,255,0.08)',
      stroke: { color: PALETTE.ui.text, width: 0.075 },
    }),
    line([watchX, 0.05, watchX + Math.sin(hand) * 0.22, 0.05 - Math.cos(hand) * 0.22], {
      color: to,
      width: 0.065,
      cap: 'round',
    }),
    rect(barX, -0.18, barW, 0.36, { r: 0.18, fill: PALETTE.ui.track }),
  ];
  if (fraction > 0) {
    children.push(
      rect(barX, -0.18, Math.max(barW * fraction, 0.36), 0.36, {
        r: 0.18,
        fill: linear(barX, 0, barX + barW, 0, [
          [0, from],
          [1, to],
        ]),
        glow: { color: withAlpha(to, 0.8 * pulse), blur: 0.25 },
        tag: 'hud:timer-bar',
      }),
    );
  }
  children.push(
    text(TIMER_W - 0.35, 0, clockText(kit.t, kit.locale, view.clockMs, 'up'), {
      size: 0.6,
      fill: low ? PALETTE.ui.danger : PALETTE.ui.text,
      align: 'right',
      maxWidth: 1.6,
      tag: 'hud:clock',
    }),
  );
  return group(layout.timerX, layout.y, children, { tag: 'hud:timer' });
}

function playerPanel(input: HudInput, layout: HudLayout, element: Element): Shape {
  const { view, kit, maxHearts, level } = input;
  const character = view.characters[element];
  const seat = view.roles[element];
  const fire = element === 'fire';
  const x0 = fire ? layout.timerX - PANEL_GAP - PANEL_W : layout.timerX + TIMER_W + PANEL_GAP;
  const { y } = layout;
  const edge = fire ? x0 : x0 + PANEL_W;
  const at = (offset: number) => edge + (fire ? offset : -offset);
  const align = fire ? 'left' : 'right';
  const total = level ? gemTotals(level)[element] : 0;
  const children: Shape[] = [
    rect(x0, y - HUD_H / 2, PANEL_W, HUD_H, {
      r: HUD_H / 2,
      fill: PALETTE.ui.panel,
      stroke: { color: withAlpha(PALETTE[element].light, 0.55), width: 0.05 },
    }),
    elementIcon(element, at(0.58), y, 0.82),
    text(at(1.15), y, seatName(kit, view, element), {
      size: 0.5,
      fill: PALETTE.ui.text,
      align,
      maxWidth: 2.55,
      tag: `hud:name:${element}`,
    }),
  ];
  // Up to five hearts, then the gems: the count fits "20/20".
  for (let i = 0; i < maxHearts; i += 1) {
    children.push(
      heart(at(4.05 + i * 0.52), y, 0.46, {
        fill: i < character.hearts ? PALETTE.ui.heart : PALETTE.ui.heartEmpty,
        tag: i < character.hearts ? 'heart:full' : 'heart:empty',
      }),
    );
  }
  children.push(
    group(at(6.88), y, gemFigure(element, 0.8)),
    text(at(7.32), y, kit.t('firewater.hud.count', { collected: character.gems, total }), {
      size: 0.5,
      fill: PALETTE.ui.text,
      align,
      maxWidth: 1.5,
      tag: `hud:gems:${element}`,
    }),
  );
  return group(0, 0, children, {
    alpha: seat && !seat.online ? 0.6 : 1,
    tag: `hud:panel:${element}`,
  });
}

/** The white frame under a QR Code the display places over it. */
function qrFrame(box: Box, tag: string): Shape {
  return rect(box.x, box.y, box.w, box.h, {
    r: 0.18,
    fill: '#ffffff',
    glow: { color: 'rgba(0,0,0,0.6)', blur: 0.35 },
    tag,
  });
}

/** Timer bar and player panels, from the countdown on; nothing in the lobby. */
export function hudShapes(input: HudInput): Shape[] {
  if (input.view.phase === 'lobby') return [];
  const layout = hudLayout(input.frame);
  return [
    timer(input, layout),
    ...ELEMENTS.map((element) => playerPanel(input, layout, element)),
    ...(input.miniQr ? [qrFrame(framedBox(MINI_QR, input.frame), 'qr:mini')] : []),
  ];
}

// ---------------------------------------------------------------------------------------------------------------
// Overlays.

export interface OverlayInput {
  readonly view: ViewState;
  readonly kit: TextKit;
  readonly maxHearts: number;
  readonly timeMs: number;
  readonly join: JoinInfo | null;
  /** The level's frame: the overlays are drawn in the level's space, and their veil covers the frame too. */
  readonly frame: Frame;
}

const CX = GRID_W / 2;

function veil(frame: Frame, alpha: number): Shape {
  const { width, height } = framedSize(frame);
  return rect(-frame.side, -frame.top, width, height, { fill: `rgba(7,10,26,${alpha})` });
}

function card(x: number, y: number, w: number, h: number, accent: string): Shape {
  return rect(x, y, w, h, {
    r: 0.6,
    fill: PALETTE.ui.card,
    stroke: { color: withAlpha(accent, 0.45), width: 0.05 },
    glow: { color: 'rgba(0,0,0,0.6)', blur: 0.8 },
  });
}

function lobby({ view, kit, timeMs, join, frame }: OverlayInput): Shape[] {
  const { t } = kit;
  const shapes: Shape[] = [veil(frame, 0.55)];
  const columnW = 12.2;
  const columnX = join ? 14.6 : CX - columnW / 2;
  const columnCX = columnX + columnW / 2;
  if (join) {
    const qrCX = LOBBY_QR.x + LOBBY_QR.w / 2;
    const code = `${join.publicCode.slice(0, 3)} ${join.publicCode.slice(3)}`;
    shapes.push(
      card(4.4, 2.2, 23.2, 13.6, PALETTE.ui.gold),
      text(qrCX, 3.45, t('firewater.display.joinTitle'), {
        size: 0.62,
        fill: PALETTE.ui.gold,
        maxWidth: LOBBY_QR.w,
      }),
      qrFrame(LOBBY_QR, 'qr:lobby'),
      text(qrCX, 12.95, t('firewater.display.joinCode', { code }), {
        size: 0.52,
        fill: PALETTE.ui.text,
        maxWidth: LOBBY_QR.w + 0.6,
      }),
      text(qrCX, 13.75, join.url.replace(/^https?:\/\//, ''), {
        size: 0.32,
        weight: 700,
        fill: PALETTE.ui.muted,
        maxWidth: LOBBY_QR.w + 0.6,
      }),
    );
  } else {
    shapes.push(card(columnX - 0.6, 2.2, columnW + 1.2, 13.6, PALETTE.ui.gold));
  }
  shapes.push(
    text(columnCX, 3.55, levelTitle(kit.t, kit.levels, view.levelIndex), {
      size: 0.8,
      fill: PALETTE.ui.text,
      maxWidth: columnW,
      tag: 'lobby:title',
    }),
  );
  ELEMENTS.forEach((element, index) => {
    const seat = view.roles[element];
    const y = 4.75 + index * 2.95;
    const colors = PALETTE[element];
    const slot: Shape[] = [
      rect(columnX, y, columnW, 2.6, {
        r: 0.4,
        fill: PALETTE.ui.row,
        stroke: { color: withAlpha(colors.light, seat ? 0.6 : 0.2), width: 0.04 },
      }),
      elementIcon(element, columnX + 1.3, y + 1.3, 1.9, {
        face: true,
        timeMs,
        alpha: seat ? (seat.online ? 1 : 0.5) : 0.35,
      }),
      text(columnX + 2.55, y + 0.8, t(ROLE_NAME_KEYS[element]), {
        size: 0.42,
        fill: colors.light,
        align: 'left',
        maxWidth: columnW - 5,
      }),
      seat
        ? text(columnX + 2.55, y + 1.65, seatName(kit, view, element), {
            size: 0.66,
            fill: PALETTE.ui.text,
            align: 'left',
            maxWidth: columnW - 2.95,
            tag: `lobby:seat:${element}`,
          })
        : text(columnX + 2.55, y + 1.65, t('firewater.lobby.waitingForPlayer'), {
            size: 0.5,
            weight: 700,
            fill: PALETTE.ui.muted,
            align: 'left',
            maxWidth: columnW - 2.95,
            tag: `lobby:seat:${element}`,
          }),
    ];
    if (seat && !seat.online) {
      slot.push(
        text(columnX + columnW - 0.35, y + 0.8, t('firewater.lobby.offline'), {
          size: 0.36,
          fill: PALETTE.ui.danger,
          align: 'right',
          maxWidth: 3,
        }),
      );
    }
    shapes.push(group(0, 0, slot, { tag: `lobby:slot:${element}` }));
  });
  const ready = ELEMENTS.every((element) => view.roles[element]?.online === true);
  if (ready) {
    shapes.push(
      text(columnCX, 11.25, t('firewater.lobby.ready'), {
        size: 0.56,
        fill: PALETTE.ui.gold,
        maxWidth: columnW,
      }),
      ...paragraph(columnCX, 12.35, t('firewater.lobby.waitingForHost'), {
        size: 0.42,
        weight: 700,
        fill: PALETTE.ui.muted,
        maxWidth: columnW,
      }),
    );
  } else {
    shapes.push(
      ...paragraph(columnCX, 11.9, t('firewater.lobby.hostHint'), {
        size: 0.4,
        weight: 700,
        fill: PALETTE.ui.muted,
        maxWidth: columnW,
      }),
    );
  }
  return [group(0, 0, shapes, { tag: 'overlay:lobby' })];
}

const secondsLeft = (end: number, tick: number) => Math.max(0, (end - tick) / TICKS_PER_SECOND);
const digitOf = (left: number) => clamp(Math.ceil(left), 1, 3);

/** The 3-2-1 digit on screen at the drawn tick, or `null` outside a countdown. The sound beeps on each one. */
export function countdownDigit(view: ViewState): number | null {
  const end = view.countdownEndTick;
  return view.phase === 'countdown' && end !== null ? digitOf(secondsLeft(end, view.tick)) : null;
}

function countdown({ view, kit, frame }: OverlayInput): Shape[] {
  const shapes: Shape[] = [veil(frame, 0.3)];
  const end = view.countdownEndTick;
  if (end !== null) {
    const left = secondsLeft(end, view.tick);
    const number = digitOf(left);
    const elapsed = clamp(number - left, 0, 1);
    const pop = 1 + 0.45 * (1 - easeOut(elapsed * 2.5));
    const alpha = elapsed > 0.85 ? 1 - (elapsed - 0.85) / 0.15 : 1;
    shapes.push(
      group(
        CX,
        8.3,
        [
          text(0, 0, formatNumber(kit.locale, number), {
            size: 4.4,
            weight: 900,
            fill: PALETTE.ui.text,
            outline: { color: PALETTE.ui.outline, width: 0.3 },
            glow: { color: PALETTE.fire.glow, blur: 0.9 },
            tag: 'countdown:number',
          }),
        ],
        { scale: pop, alpha },
      ),
    );
  }
  shapes.push(
    text(CX, 11.6, kit.t('firewater.countdown.getReady'), {
      size: 0.85,
      fill: PALETTE.ui.text,
      outline: outlined,
      maxWidth: 20,
    }),
  );
  return [group(0, 0, shapes, { tag: 'overlay:countdown' })];
}

/** "Go!" for a moment after the 3-2-1 ends. */
const GO_SECONDS = 0.9;

/** The tick of the "go" whose "Go!" is on screen at the drawn tick, or `null`. The sound plays it once. */
export function goFlashTick(view: ViewState): number | null {
  if (view.phase !== 'playing' || view.goTick === null) return null;
  const since = (view.tick - view.goTick) / TICKS_PER_SECOND;
  return since >= 0 && since < GO_SECONDS ? view.goTick : null;
}

function go({ view, kit }: OverlayInput): Shape[] {
  const goTick = goFlashTick(view);
  if (goTick === null) return [];
  const progress = (view.tick - goTick) / TICKS_PER_SECOND / GO_SECONDS;
  return [
    group(
      CX,
      8.3,
      [
        text(0, 0, kit.t('firewater.countdown.go'), {
          size: 3.2,
          weight: 900,
          fill: PALETTE.ui.gold,
          outline: { color: PALETTE.ui.outline, width: 0.25 },
          glow: { color: PALETTE.fire.glow, blur: 0.9 },
          maxWidth: 20,
        }),
      ],
      { scale: 1 + 0.5 * progress, alpha: 1 - progress, tag: 'overlay:go' },
    ),
  ];
}

function paused({ view, kit, frame }: OverlayInput): Shape[] {
  const { t } = kit;
  const who = ELEMENTS.find(
    (element) => view.waitingFor !== null && view.roles[element]?.participantId === view.waitingFor,
  );
  const shapes: Shape[] = [
    veil(frame, 0.6),
    card(8.5, 5.4, 15, 6.2, PALETTE.ui.gold),
    rect(CX - 0.42, 6.1, 0.28, 0.75, { r: 0.06, fill: PALETTE.ui.gold }),
    rect(CX + 0.14, 6.1, 0.28, 0.75, { r: 0.06, fill: PALETTE.ui.gold }),
    text(CX, 7.45, t('firewater.pause.title'), {
      size: 0.46,
      fill: PALETTE.ui.gold,
      maxWidth: 13.4,
    }),
  ];
  if (view.pausedByHost) {
    shapes.push(
      text(CX, 8.75, t('firewater.pause.byHost'), {
        size: 0.8,
        fill: PALETTE.ui.text,
        maxWidth: 13.6,
        tag: 'paused:host',
      }),
    );
  } else if (who) {
    shapes.push(
      text(CX, 8.75, t('firewater.pause.waitingFor', { nickname: seatName(kit, view, who) }), {
        size: 0.8,
        fill: PALETTE.ui.text,
        maxWidth: 13.6,
        tag: 'paused:waiting',
      }),
    );
  }
  shapes.push(
    ...paragraph(
      CX,
      10.3,
      t(view.pausedByHost ? 'firewater.pause.hostBody' : 'firewater.pause.body'),
      {
        size: 0.42,
        weight: 700,
        fill: PALETTE.ui.muted,
        maxWidth: 13.4,
      },
    ),
  );
  return [group(0, 0, shapes, { tag: 'overlay:paused' })];
}

function heartsRow(x: number, y: number, hearts: number, maxHearts: number): Shape[] {
  const shapes: Shape[] = [];
  for (let i = 0; i < maxHearts; i += 1) {
    shapes.push(
      heart(x + i * 0.46, y, 0.38, {
        fill: i < hearts ? PALETTE.ui.heart : PALETTE.ui.heartEmpty,
      }),
    );
  }
  return shapes;
}

function cleared({ view, kit, maxHearts, timeMs, frame }: OverlayInput): Shape[] {
  const { t } = kit;
  const s = timeMs / 1000;
  const shapes: Shape[] = [
    veil(frame, 0.55),
    card(7.5, 2.5, 17, 10.4, PALETTE.ui.gold),
    text(CX, 3.85, t('firewater.summary.clearedTitle'), {
      size: 1.05,
      fill: PALETTE.ui.gold,
      glow: { color: 'rgba(255,209,102,0.6)', blur: 0.5 },
      maxWidth: 15.4,
    }),
    text(CX, 4.95, levelTitle(kit.t, kit.levels, view.levelIndex), {
      size: 0.5,
      weight: 700,
      fill: PALETTE.ui.muted,
      maxWidth: 15.4,
    }),
    text(
      CX,
      6.2,
      t('firewater.summary.levelTime', {
        time: clockText(kit.t, kit.locale, view.outcome?.timeMs ?? 0, 'down'),
      }),
      {
        size: 0.78,
        fill: PALETTE.ui.text,
        maxWidth: 15.4,
        tag: 'summary:time',
      },
    ),
  ];
  for (let i = 0; i < 4; i += 1) {
    const twinkle = Math.max(0, Math.sin(s * 3 + i * 1.7));
    shapes.push(
      sparkle(i < 2 ? 8.6 + i * 0.7 : 23.4 - (i - 2) * 0.7, 3.4 + (i % 2) * 0.8, 0.22 * twinkle, {
        fill: PALETTE.ui.gold,
      }),
    );
  }
  ELEMENTS.forEach((element, index) => {
    const y = 7.75 + index * 1.5;
    const hearts = view.characters[element].hearts;
    shapes.push(
      group(
        0,
        0,
        [
          rect(8.7, y - 0.62, 14.6, 1.24, { r: 0.3, fill: PALETTE.ui.row }),
          elementIcon(element, 9.5, y, 0.95, { face: true, timeMs }),
          text(10.2, y, seatName(kit, view, element), {
            size: 0.5,
            fill: PALETTE.ui.text,
            align: 'left',
            maxWidth: 5.4,
          }),
          ...heartsRow(16, y, hearts, Math.max(maxHearts, hearts)),
          text(22.95, y, t('firewater.summary.heartsLeft', { count: hearts }), {
            size: 0.38,
            weight: 700,
            fill: PALETTE.ui.muted,
            align: 'right',
            maxWidth: 4.4,
          }),
        ],
        { tag: `summary:player:${element}` },
      ),
    );
  });
  shapes.push(
    ...paragraph(CX, 11.6, t('firewater.summary.waitingNext'), {
      size: 0.42,
      weight: 700,
      fill: PALETTE.ui.muted,
      maxWidth: 15.4,
    }),
  );
  return [group(0, 0, shapes, { tag: 'overlay:cleared' })];
}

function failed({ view, kit, frame }: OverlayInput): Shape[] {
  const { t } = kit;
  const reason = view.outcome?.reason ?? 'time';
  const icon: Shape =
    reason === 'hearts'
      ? group(CX, 6.9, [
          heart(0, 0, 1.3, {
            fill: PALETTE.ui.heart,
            glow: { color: 'rgba(255,77,109,0.6)', blur: 0.4 },
          }),
          line([0.05, -0.42, -0.12, -0.12, 0.1, 0.08, -0.06, 0.4], {
            color: PALETTE.ui.card,
            width: 0.1,
          }),
        ])
      : group(CX, 6.95, [
          rect(-0.12, -0.78, 0.24, 0.16, { r: 0.04, fill: PALETTE.ui.text }),
          circle(0, 0, 0.6, {
            fill: 'rgba(255,255,255,0.08)',
            stroke: { color: PALETTE.ui.text, width: 0.1 },
          }),
          line([0, 0, 0, -0.4], { color: PALETTE.ui.danger, width: 0.09, cap: 'round' }),
          circle(0, 0, 0.07, { fill: PALETTE.ui.danger }),
        ]);
  const shapes: Shape[] = [
    veil(frame, 0.6),
    card(8, 2.6, 16, 10.2, PALETTE.ui.danger),
    text(CX, 3.9, t('firewater.summary.failedTitle'), {
      size: 1,
      fill: PALETTE.ui.danger,
      maxWidth: 14.4,
    }),
    text(CX, 4.95, levelTitle(kit.t, kit.levels, view.levelIndex), {
      size: 0.48,
      weight: 700,
      fill: PALETTE.ui.muted,
      maxWidth: 14.4,
    }),
    icon,
    text(CX, 8.55, t(FAIL_REASON_KEYS[reason]), {
      size: 0.8,
      fill: PALETTE.ui.text,
      maxWidth: 14.4,
      tag: 'summary:reason',
    }),
    text(
      CX,
      9.6,
      t('firewater.summary.timePlayed', {
        time: clockText(kit.t, kit.locale, view.outcome?.timeMs ?? 0, 'down'),
      }),
      {
        size: 0.5,
        weight: 700,
        fill: PALETTE.ui.muted,
        maxWidth: 14.4,
        tag: 'summary:time',
      },
    ),
    ...paragraph(CX, 11.4, t('firewater.summary.waitingRestart'), {
      size: 0.42,
      weight: 700,
      fill: PALETTE.ui.muted,
      maxWidth: 14.4,
    }),
  ];
  return [group(0, 0, shapes, { tag: 'overlay:failed' })];
}

function finished({ view, kit, timeMs, frame }: OverlayInput): Shape[] {
  const { t } = kit;
  const clears = [...view.clears].sort((a, b) => a.levelIndex - b.levelIndex);
  const rowH = Math.min(0.95, 6.4 / Math.max(clears.length, 1));
  const rowsTop = 5.55;
  const total = totalClearTimeMs(clears);
  const totalY = rowsTop + rowH * clears.length + 0.85;
  const thanksY = totalY + 1.05;
  const shapes: Shape[] = [
    veil(frame, 0.6),
    card(7, 1.8, 18, thanksY + 1 - 1.8, PALETTE.ui.gold),
    text(CX, 3.05, finishedTitle(t, kit.levels, clears), {
      size: 0.92,
      fill: PALETTE.ui.gold,
      glow: { color: 'rgba(255,209,102,0.6)', blur: 0.5 },
      maxWidth: 16.6,
    }),
    text(CX, 4.05, t('firewater.summary.finalTitle'), {
      size: 0.46,
      weight: 700,
      fill: PALETTE.ui.muted,
      maxWidth: 16.6,
    }),
    text(8.4, 5.0, t('firewater.summary.levelColumn'), {
      size: 0.34,
      weight: 700,
      fill: PALETTE.ui.muted,
      align: 'left',
      maxWidth: 10,
    }),
    text(23.6, 5.0, t('firewater.summary.timeColumn'), {
      size: 0.34,
      weight: 700,
      fill: PALETTE.ui.muted,
      align: 'right',
      maxWidth: 4,
    }),
    line([8.4, 5.35, 23.6, 5.35], { color: PALETTE.ui.line, width: 0.03 }),
  ];
  const size = Math.min(0.48, rowH * 0.55);
  clears.forEach((clear, index) => {
    const y = rowsTop + rowH * (index + 0.5);
    shapes.push(
      group(
        0,
        0,
        [
          text(8.4, y, levelTitle(kit.t, kit.levels, clear.levelIndex), {
            size,
            fill: PALETTE.ui.text,
            align: 'left',
            maxWidth: 11,
          }),
          text(23.6, y, clockText(kit.t, kit.locale, clear.timeMs, 'down'), {
            size,
            fill: PALETTE.ui.text,
            align: 'right',
            maxWidth: 3.6,
          }),
        ],
        { tag: `summary:clear:${clear.levelIndex}` },
      ),
    );
  });
  shapes.push(
    line([8.4, totalY - 0.55, 23.6, totalY - 0.55], { color: PALETTE.ui.line, width: 0.03 }),
    text(
      CX,
      totalY,
      t('firewater.summary.totalTime', { time: clockText(kit.t, kit.locale, total, 'down') }),
      {
        size: 0.62,
        fill: PALETTE.ui.gold,
        maxWidth: 11,
        tag: 'summary:total',
      },
    ),
    text(CX, thanksY, t('firewater.summary.thanks'), {
      size: 0.44,
      weight: 700,
      fill: PALETTE.ui.muted,
      maxWidth: 11,
    }),
    // The two characters flank the total, celebrating.
    elementIcon('fire', 9.3, totalY + 0.5, 1.5, { face: true, timeMs }),
    elementIcon('water', 22.7, totalY + 0.5, 1.5, { face: true, timeMs }),
  );
  return [group(0, 0, shapes, { tag: 'overlay:finished' })];
}

export function overlayShapes(input: OverlayInput): Shape[] {
  switch (input.view.phase) {
    case 'lobby':
      return lobby(input);
    case 'countdown':
      return countdown(input);
    case 'playing':
      return go(input);
    case 'paused':
      return paused(input);
    case 'cleared':
      return cleared(input);
    case 'failed':
      return failed(input);
    case 'finished':
      return finished(input);
  }
}
