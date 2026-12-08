// Bandeja big screen (GDD §7): the panel on a canvas in the centre, and a DOM HUD around it: the top bar (the pair,
// the pair's score, the stage, the clock and the speed), a column per side (icon, nickname, status and a gauge with that end's
// height), the join QR Code (large in the lobby, small during a match), the room leaderboard, and overlays on the
// panel (countdowns, "Lower the bar", the wait for a partner, the result). It draws only what the server published,
// interpolated ~45 ms in the past, and decides nothing. The panel is the one the state names (the host moves the
// room through its stages), resolved from the configuration with the same `rules/` code as the server. Every text goes through `t()` and is set with `textContent`.
// It is also the only screen with sound: the events of a point and of a lost ball play an effect on the panel and a
// sound, a completed panel a fanfare, the countdowns beep and a music loop follows the phase, with a button to turn
// the sound on (browsers wait for a click) and off.
import { createJoinQr, type ExperienceUiContext } from '@vuoo/experience-sdk/client';
import { formatNumber } from '@vuoo/i18n';

import {
  BANDEJA_EVENTS,
  ballLostPayloadSchema,
  matchFinishedPayloadSchema,
  targetScoredPayloadSchema,
  PANEL_SPACE,
  stageOf,
  TICKS_PER_SECOND,
  type BallWire,
  type BandejaPublicState,
  type LeaderboardEntryWire,
  type LossCause,
  type PanelName,
  type Side,
} from '../contracts.js';
import { SIDES } from '../rules/match.js';
import { BAR_MAX, BAR_MIN, moverAt, type Point } from '../rules/physics.js';
import { createCanvas2dRenderer } from './canvas2d-renderer.js';
import { configurationOf, panelOf } from './configuration.js';
import { playedPanelNamed } from '../rules/panels/index.js';
import type { PanelSpec } from '../rules/panel.js';
import { createDisplayModel, isPublicState, RENDER_DELAY_MS } from './display-model.js';
import { el, formatClock, type Translate } from './dom.js';
import { createClockIcon, createSoundIcon } from './icons.js';
import type { Renderer } from './renderer.js';
import { buildScene, effectMs, FRAME, SCENE_SIZE, type SceneEffect } from './scene.js';
import { createWebAudioSoundBoard, type SoundBoard } from './sound-board.js';
import { countdownCues, cueStateOf, musicFor, type CueState } from './sound-cues.js';
import { createSideIcon, SIDE_COLORS } from './sides.js';

/** The panel's frame and the gauges' travel, as shares of the stage, so each gauge is level with its end. */
const STAGE_RATIO = `${String(SCENE_SIZE.width)} / ${String(SCENE_SIZE.height)}`;
const GAUGE_INSET = `${String(((FRAME + PANEL_SPACE.height - BAR_MAX) / SCENE_SIZE.height) * 100)}%`;
const GAUGE_OUTSET = `${String(((FRAME + BAR_MIN) / SCENE_SIZE.height) * 100)}%`;
/** The panel is never wider than this share of the screen. */
const STAGE_MAX_WIDTH_VW = 46;

const CSS = `
.bdj-display { position: absolute; inset: 0; overflow: hidden; display: grid; grid-template-rows: auto minmax(0, 1fr);
  gap: 3vh; padding: 3vh 3vw; box-sizing: border-box; color: #f4f6fb;
  background: radial-gradient(ellipse 80% 60% at 50% 0%, #17213b 0%, #0b1020 70%);
  font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; font-weight: 700; }
.bdj-display [hidden] { display: none !important; }
.bdj-muted { color: #9aa6bf; }
.bdj-top { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); align-items: center;
  gap: 3vw; }
.bdj-pair { display: flex; align-items: center; gap: 1.6vh; min-width: 0; }
.bdj-pair-icons { display: flex; flex: 0 0 auto; gap: 0.2vh; }
.bdj-pair-icons svg { width: 5.2vh; height: 5.2vh; }
.bdj-pair-text { display: grid; gap: 0.5vh; min-width: 0; }
.bdj-pair-names { font-size: 3.4vh; font-weight: 900; line-height: 1.1; white-space: nowrap; overflow: hidden;
  text-overflow: ellipsis; }
.bdj-label { font-size: 1.7vh; text-transform: uppercase; letter-spacing: 0.1em; }
.bdj-scorebox { display: grid; justify-items: center; gap: 0.8vh; }
.bdj-score { font-size: 7.6vh; font-weight: 900; line-height: 0.9; font-variant-numeric: tabular-nums; }
.bdj-timebox { justify-self: end; display: flex; align-items: center; gap: 1.6vh; }
.bdj-pill { display: flex; align-items: center; justify-content: center; height: 6.4vh; box-sizing: border-box;
  padding: 0 2vh; border-radius: 1.6vh; background: #151c2e; box-shadow: inset 0 0 0 0.25vh #26314d; }
.bdj-clock-text { font-size: 5.2vh; font-weight: 900; font-variant-numeric: tabular-nums; min-width: 14vh; }
.bdj-clock-text[data-low='true'] { color: #ff5a5f; box-shadow: inset 0 0 0 0.3vh #ff5a5f; }
.bdj-speed { font-size: 2.2vh; white-space: nowrap; color: #c9d2e3; }
.bdj-sound { margin-top: auto; align-self: flex-end; gap: 1vh; min-width: 6.4vh; padding: 0 1.6vh; border: 0;
  color: inherit; font: inherit; font-size: 2vh; cursor: pointer; white-space: nowrap; }
.bdj-sound svg { width: 3.4vh; height: 3.4vh; flex: 0 0 auto; }
.bdj-sound[data-status='blocked'] { background: #ffd166; color: #3d2e00; box-shadow: none; }
.bdj-sound[data-status='muted'] { color: #9aa6bf; }
.bdj-sound:focus-visible { outline: 0.4vh solid #7cc4ff; outline-offset: 0.3vh; }
.bdj-main { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); gap: 1vw; min-height: 0; }
.bdj-col { display: flex; flex-direction: column; gap: 2.4vh; min-height: 0; min-width: 0; }
.bdj-card { background: #151c2e; border-radius: 2vh; padding: 2.4vh; box-sizing: border-box;
  box-shadow: 0 0.8vh 2.4vh rgba(0,0,0,0.25); }
.bdj-seat { display: flex; align-items: center; gap: 2vh; min-height: 13vh; box-shadow: inset 0 0 0 0.4vh var(--bdj-side),
  0 0.8vh 2.4vh rgba(0,0,0,0.25); transition: opacity 0.2s; }
.bdj-seat svg { width: 7.6vh; height: 7.6vh; flex: 0 0 auto; }
.bdj-seat[data-state='empty'] { box-shadow: none; outline: 0.4vh dashed var(--bdj-side); outline-offset: -0.4vh; }
.bdj-seat[data-state='empty'] svg, .bdj-seat[data-state='offline'] { opacity: 0.45; }
.bdj-seat-text { display: grid; gap: 1vh; min-width: 0; }
.bdj-seat-name { font-size: 3.4vh; font-weight: 900; line-height: 1.1; white-space: nowrap; overflow: hidden;
  text-overflow: ellipsis; }
.bdj-seat[data-state='empty'] .bdj-seat-name { font-size: 2.8vh; color: #c9d2e3; white-space: normal; }
.bdj-seat-status { justify-self: start; padding: 0.5vh 1.4vh; border-radius: 1.4vh; font-size: 1.9vh;
  line-height: 1.3; background: #26314d; }
.bdj-seat-status[data-status='ready'] { background: #1f9d55; }
.bdj-seat-status[data-status='offline'] { background: #5b6472; }
.bdj-board-wrap { position: relative; min-height: 0; display: flex; align-items: center; justify-content: center;
  padding: 0 8vh; }
.bdj-stage { position: relative; height: min(100%, ${String(STAGE_MAX_WIDTH_VW)}vw * ${String(SCENE_SIZE.height / SCENE_SIZE.width)});
  aspect-ratio: ${STAGE_RATIO}; }
.bdj-board { position: absolute; inset: 0; border-radius: 1.6vh; overflow: hidden; background: #0b1020;
  box-shadow: 0 1.2vh 4vh rgba(0,0,0,0.45); }
.bdj-board .bdj-canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.bdj-gauge { position: absolute; top: ${GAUGE_INSET}; bottom: ${GAUGE_OUTSET}; width: 4.4vh; border-radius: 2.2vh;
  background: #151c2e; box-shadow: inset 0 0 0 0.3vh #26314d; }
.bdj-gauge[data-side='left'] { right: calc(100% + 2.2vh); }
.bdj-gauge[data-side='right'] { left: calc(100% + 2.2vh); }
.bdj-gauge-fill { position: absolute; left: 0; right: 0; bottom: 0; border-radius: 2.2vh; background: var(--bdj-side);
  opacity: 0.55; }
.bdj-gauge-mark { position: absolute; left: -0.8vh; right: -0.8vh; height: 1.2vh; margin-bottom: -0.6vh;
  border-radius: 0.6vh; background: var(--bdj-side); box-shadow: 0 0 0 0.3vh #0b1020; }
.bdj-gauge[data-limit='true'] .bdj-gauge-mark { background: #ff5a5f; }
.bdj-layer { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center;
  justify-content: center; gap: 2.2vh; padding: 4vh; text-align: center; box-sizing: border-box; }
.bdj-layer h2 { margin: 0; font-size: 5vh; font-weight: 900; line-height: 1.1; }
.bdj-layer p { margin: 0; font-size: 2.6vh; line-height: 1.3; }
.bdj-big { font-size: 20vh; font-weight: 900; line-height: 1; font-variant-numeric: tabular-nums;
  text-shadow: 0 1vh 3vh rgba(0,0,0,0.5); }
.bdj-count { background: rgba(11,16,32,0.4); }
.bdj-wait { background: rgba(48,52,60,0.82); backdrop-filter: grayscale(1) blur(2px);
  -webkit-backdrop-filter: grayscale(1) blur(2px); }
.bdj-wait .bdj-clock { width: 12vh; height: auto; }
.bdj-clock-hand { transform-origin: 32px 32px; animation: bdj-tick 4s steps(12) infinite; }
@keyframes bdj-tick { to { transform: rotate(360deg); } }
.bdj-banner { position: absolute; left: 50%; bottom: 13%; transform: translateX(-50%); box-sizing: border-box;
  width: max-content; max-width: 90%; padding: 1.2vh 2.4vh; border-radius: 1.4vh; font-size: 2.6vh; line-height: 1.25;
  text-align: center; text-wrap: balance; box-shadow: 0 1vh 3vh rgba(0,0,0,0.45); }
.bdj-lower { background: #ffd166; color: #3d2e00; font-weight: 900;
  animation: bdj-pulse 0.9s ease-in-out infinite alternate; }
@keyframes bdj-pulse { to { transform: translateX(-50%) scale(1.04); } }
.bdj-lobby-hint { background: rgba(11,16,32,0.88); box-shadow: inset 0 0 0 0.25vh #26314d, 0 1vh 3vh rgba(0,0,0,0.45); }
.bdj-result { background: rgba(11,16,32,0.9); }
.bdj-result h2 { font-size: 6vh; }
.bdj-result[data-completed='true'] h2 { color: #2bb673; }
.bdj-result .bdj-result-score { font-size: 5vh; font-weight: 900; }
.bdj-join { display: grid; justify-items: center; gap: 1.2vh; background: #fff; color: #0b1020; text-align: center; }
.bdj-join b { font-size: 3vh; }
.bdj-join svg { display: block; width: min(100%, 34vh); height: auto; }
.bdj-join span { font-size: 2.4vh; }
.bdj-join-mini { margin-top: auto; display: flex; align-items: center; gap: 2vh; background: #fff; color: #0b1020;
  padding: 1.6vh; }
.bdj-join-mini svg { display: block; width: 13vh; height: 13vh; flex: 0 0 auto; }
.bdj-join-mini div { display: grid; gap: 0.6vh; font-size: 2vh; min-width: 0; }
.bdj-join-mini b { font-size: 2.4vh; }
.bdj-display .bdj-url { font-size: 1.9vh; color: #3b4a6b; overflow-wrap: anywhere; user-select: all;
  -webkit-user-select: all; cursor: text; }
.bdj-join-mini .bdj-url { font-size: 1.6vh; }
.bdj-leaders { min-height: 0; overflow: hidden; }
.bdj-leaders h3 { margin: 0 0 1.6vh; font-size: 2.8vh; }
.bdj-leaders table { width: 100%; border-collapse: collapse; font-size: 2.2vh; font-variant-numeric: tabular-nums; }
.bdj-leaders th { text-align: left; vertical-align: bottom; font-size: 1.5vh; line-height: 1.2;
  text-transform: uppercase; letter-spacing: 0.06em; color: #9aa6bf; font-weight: 700; padding: 0 0.8vh 0.8vh; }
.bdj-leaders td { padding: 0.9vh 0.8vh; border-top: 0.15vh solid #26314d; white-space: nowrap; }
.bdj-leaders td.bdj-name { width: 100%; white-space: normal; overflow-wrap: anywhere; line-height: 1.2; }
.bdj-leaders th.bdj-num { text-align: right; }
.bdj-leaders .bdj-num { text-align: right; }
.bdj-leaders tr[data-current='true'] td { background: #1f9d55; color: #fff; }
.bdj-leaders tr[data-current='true'] td:first-child { border-radius: 1vh 0 0 1vh; }
.bdj-leaders tr[data-current='true'] td:last-child { border-radius: 0 1vh 1vh 0; }
.bdj-leaders p { margin: 0; font-size: 2.2vh; line-height: 1.3; }
@media (prefers-reduced-motion: reduce) { .bdj-clock-hand, .bdj-lower { animation: none; }
  .bdj-seat { transition: none; } }
`;

type Context = ExperienceUiContext<BandejaPublicState>;

/** The clock turns red in the last seconds. */
const LOW_TIME_MS = 10_000;
/** "Go!" stays on the panel this long after the start. */
const GO_MS = 1000;

interface SeatView {
  readonly card: HTMLElement;
  readonly name: HTMLElement;
  readonly status: HTMLElement;
  readonly gauge: HTMLElement;
  readonly gaugeFill: HTMLElement;
  readonly gaugeMark: HTMLElement;
  shown: string;
}

/** Mounts the big screen in `element`; returns the unmount function that removes everything it created. */
export function mountBandejaDisplay(
  element: HTMLElement,
  context: Context,
  createRenderer: (doc: Document) => Renderer = createCanvas2dRenderer,
  createSound: (win: (Window & typeof globalThis) | null) => SoundBoard = createWebAudioSoundBoard,
): () => void {
  const doc = element.ownerDocument;
  const win = doc.defaultView;
  const t: Translate = (key, params) => context.t(key, params);
  const clock = (ms: number) => formatClock(t, context.locale, ms);
  const number = (value: number) => formatNumber(context.locale, value);
  const configuration = configurationOf(context.configuration);
  /** A preset room moves through stages; a custom room has its own panel only. */
  const staged = configuration.panelPreset !== 'custom';
  /** The panels as played, by name, each with its holes numbered from 1 in the panel's order. */
  const panels = new Map<PanelName, { panel: PanelSpec; holeNumbers: string[] }>();
  const panelNamed = (name: PanelName) => {
    let found = panels.get(name);
    if (!found) {
      let panel: PanelSpec;
      try {
        panel = playedPanelNamed(configuration, name);
      } catch {
        panel = panelOf(configuration);
      }
      found = { panel, holeNumbers: panel.holes.map((_, index) => number(index + 1)) };
      panels.set(name, found);
    }
    return found;
  };
  /** The panel played now: the room's own until the first state arrives. */
  let shown = panelNamed(configuration.panelPreset);
  let shownName: PanelName = configuration.panelPreset;
  /** Centre of what took a lost ball, where the effect ends; `null` off a side. */
  const lostAt = (cause: LossCause, index: number | null): Point | null => {
    if (index === null || cause === 'side') return null;
    if (cause === 'mover') {
      const mover = shown.panel.movers?.[index];
      return mover ? moverAt(mover, latest?.elapsedTicks ?? 0, configuration.speed) : null;
    }
    const [x, y] = (cause === 'bomb' ? (shown.panel.bombs ?? []) : shown.panel.holes)[index] ?? [];
    return x === undefined || y === undefined ? null : { x, y };
  };
  const durationMs = configuration.durationSec * 1000;
  const model = createDisplayModel();

  const style = el(doc, 'style');
  style.textContent = CSS;
  const root = el(doc, 'div', 'bdj-display');
  root.dataset.testid = 'bandeja-display';

  // Top bar: the pair, the pair's score, the clock and the speed.
  const top = el(doc, 'header', 'bdj-top');
  const pair = el(doc, 'div', 'bdj-pair');
  const pairIcons = el(doc, 'div', 'bdj-pair-icons');
  pairIcons.append(createSideIcon(doc, 'left'), createSideIcon(doc, 'right'));
  const pairText = el(doc, 'div', 'bdj-pair-text');
  const pairNames = el(doc, 'span', 'bdj-pair-names');
  pairNames.dataset.testid = 'bandeja-pair';
  pairText.append(pairNames, el(doc, 'span', 'bdj-label bdj-muted', t('bandeja.display.mode')));
  pair.append(pairIcons, pairText);
  const scoreBox = el(doc, 'div', 'bdj-scorebox');
  const score = el(doc, 'span', 'bdj-score');
  score.dataset.testid = 'bandeja-score';
  scoreBox.append(el(doc, 'span', 'bdj-label bdj-muted', t('bandeja.display.scoreLabel')), score);
  const timeBox = el(doc, 'div', 'bdj-timebox');
  const clockText = el(doc, 'span', 'bdj-clock-text bdj-pill');
  clockText.dataset.testid = 'bandeja-clock';
  const speed = el(
    doc,
    'span',
    'bdj-speed bdj-pill',
    t('bandeja.display.speed', {
      speed: formatNumber(context.locale, configuration.speed, {
        minimumFractionDigits: 1,
        maximumFractionDigits: 2,
      }),
    }),
  );
  speed.dataset.testid = 'bandeja-speed';
  const soundButton = el(doc, 'button', 'bdj-sound bdj-pill');
  soundButton.type = 'button';
  soundButton.dataset.testid = 'bandeja-sound';
  const stagePill = el(doc, 'span', 'bdj-speed bdj-pill');
  stagePill.dataset.testid = 'bandeja-stage';
  stagePill.hidden = !staged;
  timeBox.append(stagePill, speed, clockText);
  top.append(pair, scoreBox, timeBox);

  // A column per side with its seat card; the gauge with that end's height goes next to the panel.
  const seats = {} as Record<Side, SeatView>;
  const columns = {} as Record<Side, HTMLElement>;
  for (const side of SIDES) {
    const column = el(doc, 'div', 'bdj-col');
    column.dataset.side = side;
    column.style.setProperty('--bdj-side', SIDE_COLORS[side].fill);
    const card = el(doc, 'div', 'bdj-seat bdj-card');
    card.dataset.testid = `bandeja-seat-${side}`;
    const text = el(doc, 'div', 'bdj-seat-text');
    const name = el(doc, 'span', 'bdj-seat-name');
    const status = el(doc, 'span', 'bdj-seat-status');
    text.append(name, status);
    card.append(createSideIcon(doc, side), text);
    const gauge = el(doc, 'div', 'bdj-gauge');
    gauge.dataset.testid = `bandeja-gauge-${side}`;
    gauge.setAttribute('aria-hidden', 'true');
    const gaugeFill = el(doc, 'div', 'bdj-gauge-fill');
    const gaugeMark = el(doc, 'div', 'bdj-gauge-mark');
    gauge.append(gaugeFill, gaugeMark);
    gauge.dataset.side = side;
    gauge.style.setProperty('--bdj-side', SIDE_COLORS[side].fill);
    column.append(card);
    seats[side] = { card, name, status, gauge, gaugeFill, gaugeMark, shown: '' };
    columns[side] = column;
  }

  // The join QR Code: large in the lobby, small during a match.
  const join = context.join ?? null;
  const bigJoin = el(doc, 'div', 'bdj-join bdj-card');
  bigJoin.dataset.testid = 'bandeja-join';
  const miniJoin = el(doc, 'div', 'bdj-join-mini bdj-card');
  miniJoin.dataset.testid = 'bandeja-join-mini';
  if (join) {
    const qrLabel = t('bandeja.display.joinQrLabel', { url: join.url });
    const code = t('bandeja.display.joinCode', { code: join.publicCode });
    // The link itself, to copy and send: one click selects all of it.
    const urlText = () => {
      return el(doc, 'span', 'bdj-url', join.url);
    };
    bigJoin.append(
      el(doc, 'b', '', t('bandeja.display.joinTitle')),
      createJoinQr(doc, join.url, qrLabel),
      el(doc, 'span', '', code),
      urlText(),
    );
    const miniText = el(doc, 'div');
    miniText.append(
      el(doc, 'b', '', t('bandeja.display.joinTitle')),
      el(doc, 'span', '', code),
      urlText(),
    );
    miniJoin.append(createJoinQr(doc, join.url, qrLabel), miniText);
  }
  columns.left.append(bigJoin, miniJoin);

  // The room leaderboard: in the lobby and with the results.
  const leaders = el(doc, 'section', 'bdj-leaders bdj-card');
  leaders.dataset.testid = 'bandeja-leaderboard';
  const leadersTable = el(doc, 'table');
  const leadersHead = el(doc, 'tr');
  leadersHead.append(
    el(doc, 'th', 'bdj-num', t('bandeja.display.colRank')),
    ...(staged ? [el(doc, 'th', 'bdj-num', t('bandeja.display.colStage'))] : []),
    el(doc, 'th', '', t('bandeja.display.colPair')),
    el(doc, 'th', 'bdj-num', t('bandeja.display.colPoints')),
    el(doc, 'th', 'bdj-num', t('bandeja.display.colTime')),
  );
  const thead = el(doc, 'thead');
  thead.append(leadersHead);
  const leadersBody = el(doc, 'tbody');
  leadersTable.append(thead, leadersBody);
  const leadersEmpty = el(doc, 'p', 'bdj-muted', t('bandeja.display.leaderboardEmpty'));
  leaders.append(
    el(doc, 'h3', '', t('bandeja.display.leaderboardTitle')),
    leadersTable,
    leadersEmpty,
  );
  columns.right.append(leaders, soundButton);

  // The panel, with its overlays.
  const boardWrap = el(doc, 'div', 'bdj-board-wrap');
  const board = el(doc, 'div', 'bdj-board');
  board.dataset.testid = 'bandeja-board';
  const renderer = createRenderer(doc);
  renderer.mount(board);

  const count = el(doc, 'div', 'bdj-layer bdj-count');
  count.dataset.testid = 'bandeja-countdown';
  const countTitle = el(doc, 'h2');
  const countBig = el(doc, 'span', 'bdj-big');
  count.append(countTitle, countBig);

  const wait = el(doc, 'div', 'bdj-layer bdj-wait');
  wait.dataset.testid = 'bandeja-waiting';
  wait.setAttribute('role', 'status');
  const waitTitle = el(doc, 'h2');
  wait.append(createClockIcon(doc), waitTitle, el(doc, 'p', '', t('bandeja.display.waitingBody')));

  const lower = el(doc, 'div', 'bdj-banner bdj-lower');
  lower.dataset.testid = 'bandeja-lower';

  const lobbyHint = el(doc, 'div', 'bdj-banner bdj-lobby-hint');
  lobbyHint.dataset.testid = 'bandeja-lobby-hint';

  const result = el(doc, 'div', 'bdj-layer bdj-result');
  result.dataset.testid = 'bandeja-result';
  const resultTitle = el(doc, 'h2');
  const resultScore = el(doc, 'span', 'bdj-result-score');
  const resultTime = el(doc, 'p');
  const resultBombs = el(doc, 'p');
  resultBombs.dataset.testid = 'bandeja-result-bombs';
  const resultBack = el(doc, 'p', 'bdj-muted');
  result.append(resultTitle, resultScore, resultBombs, resultTime, resultBack);

  board.append(count, wait, lower, lobbyHint, result);
  // The panel and, on each side of it, the gauge of that end, level with the bar's travel.
  const stage = el(doc, 'div', 'bdj-stage');
  stage.append(seats.left.gauge, board, seats.right.gauge);
  boardWrap.append(stage);

  const main = el(doc, 'div', 'bdj-main');
  main.append(columns.left, boardWrap, columns.right);
  root.append(top, main);
  element.append(style, root);

  const sound = createSound(win);
  function renderSound(): void {
    const status = sound.status();
    soundButton.hidden = status === 'unavailable';
    soundButton.dataset.status = status;
    const label =
      status === 'on'
        ? t('bandeja.display.soundMute')
        : status === 'muted'
          ? t('bandeja.display.soundUnmute')
          : t('bandeja.display.soundBlocked');
    soundButton.title = label;
    soundButton.setAttribute('aria-label', label);
    soundButton.setAttribute('aria-pressed', String(status === 'on'));
    // Icon only once the sound works; while blocked, say what to do.
    soundButton.replaceChildren(createSoundIcon(doc, status === 'on'));
    if (status === 'blocked') soundButton.append(el(doc, 'span', '', label));
  }
  soundButton.addEventListener('click', () => {
    if (sound.status() === 'on') sound.mute();
    else sound.enable();
  });
  // Any gesture on the page lifts the browser's block, but never undoes a mute.
  const onGesture = (event: Event) => {
    if (event.target instanceof Node && soundButton.contains(event.target)) return;
    if (sound.status() === 'blocked') sound.enable();
  };
  doc.addEventListener('pointerdown', onGesture);
  doc.addEventListener('keydown', onGesture);
  const offSound = sound.onChange(renderSound);
  renderSound();

  // Nothing but the panel until the first state arrives.
  for (const node of [count, wait, lower, lobbyHint, result, miniJoin, leaders]) node.hidden = true;

  const pairName = (left: string, right: string, number: number) =>
    left && right
      ? t('bandeja.display.pair', { left, right })
      : t('bandeja.display.pairNumber', { number: formatNumber(context.locale, number) });

  function renderSeat(state: BandejaPublicState, side: Side): void {
    const view = seats[side];
    const seat = state.seats[side];
    const inLobby = state.phase === 'lobby';
    const status = !seat
      ? 'empty'
      : !seat.online
        ? 'offline'
        : inLobby
          ? seat.ready
            ? 'ready'
            : 'notReady'
          : 'playing';
    const key = `${status}:${seat?.nickname ?? ''}`;
    if (key === view.shown) return;
    view.shown = key;
    view.card.dataset.state = status === 'empty' || status === 'offline' ? status : 'seated';
    view.name.textContent = seat ? seat.nickname : t(`bandeja.display.seatFree.${side}`);
    view.status.dataset.status = status;
    view.status.hidden = status === 'playing';
    view.status.textContent =
      status === 'empty'
        ? t('bandeja.display.seatJoin')
        : status === 'offline'
          ? t('bandeja.display.seatOffline')
          : status === 'ready'
            ? t('bandeja.display.seatReady')
            : status === 'notReady'
              ? t('bandeja.display.seatNotReady')
              : '';
  }

  function renderLeaderboard(
    entries: readonly LeaderboardEntryWire[],
    current: number | null,
  ): void {
    leadersEmpty.hidden = entries.length > 0;
    leadersTable.hidden = entries.length === 0;
    leadersBody.replaceChildren(
      ...entries.map((entry, index) => {
        const row = el(doc, 'tr');
        row.dataset.current = String(entry.matchId === current);
        row.append(
          el(doc, 'td', 'bdj-num', number(index + 1)),
          ...(staged ? [el(doc, 'td', 'bdj-num', number(stageOf(entry.panel)))] : []),
          el(doc, 'td', 'bdj-name', pairName(entry.left, entry.right, entry.pair)),
          el(
            doc,
            'td',
            'bdj-num',
            t('bandeja.display.score', {
              score: number(entry.score),
              total: number(entry.targetsTotal),
            }),
          ),
          el(
            doc,
            'td',
            'bdj-num',
            entry.completed && entry.remainingMs !== null
              ? clock(entry.remainingMs)
              : t('bandeja.display.noTime'),
          ),
        );
        return row;
      }),
    );
  }

  const secondsUntil = (state: BandejaPublicState) =>
    state.phaseEndTick === null
      ? 0
      : Math.max(0, Math.ceil((state.phaseEndTick - state.tick) / TICKS_PER_SECOND));

  let lastPublic: unknown;
  let latest: BandejaPublicState | null = null;
  /** The ball as last published, where a lost ball starts falling from. */
  let lastBall: BallWire | null = null;
  /** Effects on the panel, started by the events. */
  let effects: SceneEffect[] = [];
  /** What the last state meant for the sound. */
  let lastCue: CueState | null = null;

  /** A short pop of the score when it goes up. */
  const bump = (node: HTMLElement) => {
    if (typeof node.animate !== 'function' || reducedMotion()) return;
    node.animate(
      [
        { transform: 'scale(1)' },
        { transform: 'scale(1.35)', offset: 0.3 },
        { transform: 'scale(1)' },
      ],
      { duration: 500, easing: 'ease-out' },
    );
  };
  const reducedMotion = () => win?.matchMedia('(prefers-reduced-motion: reduce)').matches === true;
  let leadersKey = '';

  function readSnapshot(): void {
    const snapshot = context.getSnapshot();
    if (snapshot.publicState === lastPublic) return;
    lastPublic = snapshot.publicState;
    if (!isPublicState(snapshot.publicState)) return;
    const state = snapshot.publicState;
    if (latest && state.score > latest.score && state.matchId === latest.matchId) bump(score);
    latest = state;
    if (state.panel !== shownName) {
      // The host moved the room to another stage: its panel, without the effects of the last one.
      shownName = state.panel;
      shown = panelNamed(state.panel);
      effects = [];
    }
    stagePill.textContent = t('bandeja.display.stage', {
      panel: t(`bandeja.config.panelPreset.option.${state.panel}`),
    });
    if (state.ball) lastBall = state.ball;
    model.push(state, performance.now());
    const cue = cueStateOf(state);
    for (const countdown of countdownCues(lastCue, cue)) sound.play(countdown);
    lastCue = cue;
    sound.setMusic(musicFor(state.phase));
    const { phase } = state;
    root.dataset.phase = phase;

    const left = state.seats.left;
    const right = state.seats.right;
    pairNames.textContent =
      left && right
        ? t('bandeja.display.pair', { left: left.nickname, right: right.nickname })
        : t('bandeja.display.waitingPlayers');
    score.textContent = t('bandeja.display.score', {
      score: number(state.score),
      total: number(state.targetsTotal),
    });
    clockText.textContent = clock(state.remainingMs);
    clockText.dataset.low = String(
      (phase === 'playing' || phase === 'paused') && state.remainingMs <= LOW_TIME_MS,
    );
    for (const side of SIDES) renderSeat(state, side);

    const inLobby = phase === 'lobby';
    const inMatch = !inLobby && phase !== 'results';
    for (const side of SIDES) seats[side].gauge.hidden = !inMatch;
    bigJoin.hidden = join === null || !inLobby;
    miniJoin.hidden = join === null || inLobby;

    // Countdowns: the start, "Go!" in its first second, and the resume after a pause.
    const resuming = phase === 'paused' && state.phaseEndTick !== null;
    const going = phase === 'playing' && durationMs - state.remainingMs < GO_MS;
    count.hidden = !(phase === 'countdown' || resuming || going);
    countTitle.textContent = going ? '' : t('bandeja.display.getReady');
    countTitle.hidden = going;
    countBig.textContent = going
      ? t('bandeja.display.go')
      : number(Math.max(1, secondsUntil(state)));

    const waiting = phase === 'paused' && !resuming;
    wait.hidden = !waiting;
    if (waiting) {
      const away = SIDES.map((side) => state.seats[side]).find((seat) => seat && !seat.online);
      waitTitle.textContent = away
        ? t('bandeja.display.waitingFor', { nickname: away.nickname })
        : t('bandeja.display.waitingPartner');
    }

    lower.hidden = !(phase === 'playing' && state.lowerBar);
    if (!lower.hidden) {
      const trap =
        state.lostCause === 'hole' && state.lostHole !== null
          ? shown.holeNumbers[state.lostHole]
          : undefined;
      lower.textContent =
        state.lostCause === 'bomb'
          ? t('bandeja.display.lowerBar.bomb')
          : state.lostCause === 'mover'
            ? t('bandeja.display.lowerBar.mover')
            : trap === undefined
              ? t('bandeja.display.lowerBar.side')
              : t('bandeja.display.lowerBar.hole', { number: trap });
    }

    lobbyHint.hidden = !inLobby;
    lobbyHint.textContent = t(
      !left || !right
        ? 'bandeja.display.lobbyJoin'
        : left.ready && right.ready
          ? 'bandeja.display.lobbyHost'
          : 'bandeja.display.lobbyReady',
    );

    result.hidden = phase !== 'results' || state.result === null;
    if (phase === 'results' && state.result) {
      const done = state.result;
      result.dataset.completed = String(done.completed);
      resultTitle.textContent = t(
        done.completed ? 'bandeja.display.completed' : 'bandeja.display.timeUp',
      );
      resultScore.textContent = t('bandeja.display.targets', {
        score: number(done.targetsScored),
        count: done.targetsTotal,
        total: number(done.targetsTotal),
      });
      resultBombs.hidden = done.bombs === 0;
      resultBombs.textContent =
        done.bombs === 0
          ? ''
          : t('bandeja.display.bombs', {
              bombs: number(done.bombs),
              points: number(done.score),
            });
      resultTime.hidden = done.remainingMs === null;
      resultTime.textContent =
        done.remainingMs === null
          ? ''
          : t('bandeja.display.remaining', { time: clock(done.remainingMs) });
      const back = secondsUntil(state);
      resultBack.textContent = t('bandeja.display.backToLobby', {
        count: back,
        seconds: number(back),
      });
    }

    leaders.hidden = !(inLobby || phase === 'results');
    const current = phase === 'results' ? (state.result?.matchId ?? null) : null;
    const key = JSON.stringify([state.leaderboard, current]);
    if (key !== leadersKey) {
      leadersKey = key;
      renderLeaderboard(state.leaderboard, current);
    }
  }

  /** Height of an end as a fraction of its travel, to a thousandth. */
  const fractionOf = (height: number) =>
    Math.round(((height - BAR_MIN) / (BAR_MAX - BAR_MIN)) * 1000) / 1000;

  function draw(): void {
    readSnapshot();
    const now = performance.now();
    if (effects.length > 0) {
      effects = effects.filter((effect) => now < effect.startMs + effectMs(effect));
    }
    const frame = model.sample(now);
    const state = frame?.state ?? latest;
    if (!state) return;
    const bar = frame?.bar ?? state.bar;
    renderer.draw(
      buildScene({
        panel: shown.panel,
        openSides: configuration.openSides,
        speed: configuration.speed,
        phase: state.phase,
        bar,
        atLimit: state.bar.atLimit,
        ball: frame ? frame.ball : state.ball,
        tick: frame?.tick ?? state.tick,
        elapsedTicks: frame?.elapsedTicks ?? state.elapsedTicks,
        target: state.target,
        lowerBar: state.lowerBar,
        lostCause: state.lostCause,
        lostHole: state.lostHole,
        effects,
        timeMs: now,
        targetLabel: t('bandeja.display.target'),
        holeNumbers: shown.holeNumbers,
      }),
    );
    for (const side of SIDES) {
      const view = seats[side];
      if (view.gauge.hidden) continue;
      const fraction = fractionOf(bar[side]);
      view.gauge.dataset.level = String(fraction);
      view.gaugeFill.style.height = `${String(fraction * 100)}%`;
      // The gauge spans the bar's travel, so the mark is level with the end it shows.
      view.gaugeMark.style.bottom = `${String(fraction * 100)}%`;
      view.gauge.dataset.limit = String(state.bar.atLimit);
    }
  }

  let frameId = 0;
  const raf = (run: () => void) => (win ?? window).requestAnimationFrame(run);
  function loop(): void {
    draw();
    frameId = raf(loop);
  }
  const onResize = () => {
    renderer.resize();
  };
  win?.addEventListener('resize', onResize);
  readSnapshot();
  frameId = raf(loop);
  const unsubscribe = context.subscribe(readSnapshot);
  const offEvent = context.onEvent((event) => {
    // Started as late as the panel is drawn, so the effect meets the ball where it is seen.
    const startMs = performance.now() + RENDER_DELAY_MS;
    if (event.type === BANDEJA_EVENTS.targetScored) {
      const scored = targetScoredPayloadSchema.safeParse(event.payload);
      if (!scored.success) return;
      const text = t('bandeja.display.scorePop', { points: number(1) });
      effects.push({ kind: 'score', hole: scored.data.hole, text, startMs });
      sound.play('score');
    } else if (event.type === BANDEJA_EVENTS.ballLost) {
      const lost = ballLostPayloadSchema.safeParse(event.payload);
      if (!lost.success) return;
      const { cause, hole, penalty } = lost.data;
      const to = lostAt(cause, hole);
      const from = lastBall ?? to ?? { x: PANEL_SPACE.width / 2, y: 0 };
      const blast = cause === 'bomb';
      effects.push({ kind: 'fall', to, from: { x: from.x, y: from.y }, blast, startMs });
      if (penalty > 0 && to) {
        const text = t('bandeja.display.penaltyPop', { points: number(penalty) });
        effects.push({ kind: 'penalty', at: to, text, startMs });
      }
      lastBall = null;
      sound.play(blast ? 'bomb' : 'lost');
    } else if (event.type === BANDEJA_EVENTS.matchFinished) {
      const finished = matchFinishedPayloadSchema.safeParse(event.payload);
      if (finished.success && finished.data.completed) sound.play('complete');
    }
  });

  return () => {
    unsubscribe();
    offEvent();
    offSound();
    doc.removeEventListener('pointerdown', onGesture);
    doc.removeEventListener('keydown', onGesture);
    sound.destroy();
    (win ?? window).cancelAnimationFrame(frameId);
    win?.removeEventListener('resize', onResize);
    renderer.destroy();
    style.remove();
    root.remove();
  };
}
