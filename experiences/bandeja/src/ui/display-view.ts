// Bandeja big screen (GDD §7): the panel on a canvas in the centre, and a DOM HUD around it: the top bar (the pair,
// the pair's score, the clock and the speed), a column per side (icon, nickname, status and a gauge with that end's
// height), the join QR Code (large in the lobby, small during a match), the room leaderboard, and overlays on the
// panel (countdowns, "Lower the bar", the wait for a partner, the result). It draws only what the server published,
// interpolated ~45 ms in the past, and decides nothing. The panel comes from the configuration through the same
// `rules/` code as the server. Every text goes through `t()` and is set with `textContent`.
import { createJoinQr, type ExperienceUiContext } from '@vuoo/experience-sdk/client';
import { formatNumber } from '@vuoo/i18n';

import {
  TICKS_PER_SECOND,
  type BandejaPublicState,
  type LeaderboardEntryWire,
  type Side,
} from '../contracts.js';
import { SIDES } from '../rules/match.js';
import { BAR_MAX, BAR_MIN } from '../rules/physics.js';
import { createCanvas2dRenderer } from './canvas2d-renderer.js';
import { configurationOf, panelOf } from './configuration.js';
import { createDisplayModel, isPublicState } from './display-model.js';
import { el, formatClock, type Translate } from './dom.js';
import { createClockIcon } from './icons.js';
import type { Renderer } from './renderer.js';
import { buildScene } from './scene.js';
import { createSideIcon, SIDE_COLORS } from './sides.js';

const CSS = `
.bdj-display { position: absolute; inset: 0; overflow: hidden; display: grid; grid-template-rows: auto 1fr;
  gap: 2vh; padding: 2.5vh 2.5vw; box-sizing: border-box; background: #0b1020; color: #f4f6fb;
  font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; font-weight: 700; }
.bdj-display [hidden] { display: none !important; }
.bdj-muted { color: #9aa6bf; }
.bdj-top { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 2vw; }
.bdj-pair { display: flex; align-items: center; gap: 1.2vw; min-width: 0; }
.bdj-pair-icons { display: flex; flex: 0 0 auto; }
.bdj-pair-icons svg { width: 6vh; height: 6vh; }
.bdj-pair-icons svg + svg { margin-left: -1.2vh; }
.bdj-pair-text { display: grid; min-width: 0; }
.bdj-pair-names { font-size: 3.2vh; font-weight: 900; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.bdj-pair-mode { font-size: 2vh; }
.bdj-scorebox { display: grid; justify-items: center; }
.bdj-scorebox small { font-size: 1.9vh; text-transform: uppercase; letter-spacing: 0.08em; }
.bdj-score { font-size: 7vh; font-weight: 900; line-height: 1; font-variant-numeric: tabular-nums; }
.bdj-timebox { justify-self: end; display: flex; align-items: center; gap: 1.5vw; }
.bdj-clock-text { font-size: 7vh; font-weight: 900; line-height: 1; font-variant-numeric: tabular-nums; }
.bdj-clock-text[data-low='true'] { color: #ff5a5f; }
.bdj-speed { padding: 0.8vh 1.4vw; border-radius: 999px; background: #1d2740; font-size: 2.2vh; white-space: nowrap; }
.bdj-main { display: grid; grid-template-columns: 1fr auto 1fr; gap: 2.5vw; min-height: 0; }
.bdj-col { display: flex; flex-direction: column; gap: 2.5vh; min-height: 0; min-width: 0; }
.bdj-col[data-side='left'] { align-items: flex-end; }
.bdj-col[data-side='right'] { align-items: flex-start; }
.bdj-card { background: #151c2e; border-radius: 2vh; padding: 2vh 1.5vw; box-sizing: border-box; }
.bdj-seat { display: flex; align-items: center; gap: 1.2vw; width: min(100%, 44vh);
  border: 0.5vh solid var(--bdj-side); transition: opacity 0.2s; }
.bdj-seat svg { width: 9vh; height: 9vh; flex: 0 0 auto; }
.bdj-seat[data-state='empty'] svg, .bdj-seat[data-state='offline'] { opacity: 0.45; }
.bdj-seat[data-state='empty'] { border-style: dashed; }
.bdj-seat-text { display: grid; gap: 0.6vh; min-width: 0; }
.bdj-seat-name { font-size: 3.4vh; font-weight: 900; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.bdj-seat-status { justify-self: start; padding: 0.4vh 1vw; border-radius: 999px; font-size: 1.9vh;
  background: #26314d; }
.bdj-seat-status[data-status='ready'] { background: #1f9d55; }
.bdj-seat-status[data-status='offline'] { background: #5b6472; }
.bdj-gauge { position: relative; flex: 0 0 auto; width: 5vh; height: 42vh; border-radius: 2.5vh; background: #151c2e;
  box-shadow: inset 0 0 0 0.3vh #26314d; }
.bdj-gauge-fill { position: absolute; left: 0; right: 0; bottom: 0; border-radius: 2.5vh; background: var(--bdj-side);
  opacity: 0.55; }
.bdj-gauge-mark { position: absolute; left: -0.8vh; right: -0.8vh; height: 1.2vh;
  border-radius: 0.6vh; background: var(--bdj-side); box-shadow: 0 0 0 0.3vh #0b1020; }
.bdj-gauge[data-limit='true'] .bdj-gauge-mark { background: #ff5a5f; }
.bdj-board { position: relative; height: 100%; aspect-ratio: 1000 / 1200; max-width: 46vw; border-radius: 2vh;
  overflow: hidden; background: #151c2e; }
.bdj-board .bdj-canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.bdj-layer { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center;
  justify-content: center; gap: 2vh; padding: 4vh; text-align: center; box-sizing: border-box; }
.bdj-layer h2 { margin: 0; font-size: 5vh; font-weight: 900; }
.bdj-layer p { margin: 0; font-size: 2.6vh; }
.bdj-big { font-size: 20vh; font-weight: 900; line-height: 1; font-variant-numeric: tabular-nums;
  text-shadow: 0 1vh 3vh rgba(0,0,0,0.5); }
.bdj-count { background: rgba(11,16,32,0.35); }
.bdj-wait { background: rgba(48,52,60,0.8); backdrop-filter: grayscale(1) blur(2px);
  -webkit-backdrop-filter: grayscale(1) blur(2px); }
.bdj-wait .bdj-clock { width: 12vh; height: auto; }
.bdj-clock-hand { transform-origin: 32px 32px; animation: bdj-tick 4s steps(12) infinite; }
@keyframes bdj-tick { to { transform: rotate(360deg); } }
.bdj-lower { position: absolute; top: 3vh; left: 50%; transform: translateX(-50%); padding: 1.2vh 2vw;
  border-radius: 1.5vh; background: #ffd166; color: #3d2e00; font-size: 3.6vh; font-weight: 900; white-space: nowrap;
  box-shadow: 0 1vh 3vh rgba(0,0,0,0.4); animation: bdj-pulse 0.9s ease-in-out infinite alternate; }
@keyframes bdj-pulse { to { transform: translateX(-50%) scale(1.06); } }
.bdj-lobby-hint { position: absolute; left: 0; right: 0; top: 3vh; margin: 0 auto; width: fit-content;
  max-width: 90%; padding: 1.2vh 2vw; border-radius: 1.5vh; background: rgba(11,16,32,0.85); font-size: 2.6vh;
  text-align: center; }
.bdj-result { background: rgba(11,16,32,0.78); }
.bdj-result h2 { font-size: 6vh; }
.bdj-result[data-completed='true'] h2 { color: #2bb673; }
.bdj-result .bdj-result-score { font-size: 5vh; font-weight: 900; }
.bdj-join { display: grid; justify-items: center; gap: 1vh; width: min(100%, 44vh); background: #fff; color: #0b1020;
  text-align: center; }
.bdj-join b { font-size: 3vh; }
.bdj-join svg { display: block; width: 100%; height: auto; }
.bdj-join span { font-size: 2.4vh; }
.bdj-join-mini { margin-top: auto; display: flex; align-items: center; gap: 1vw; background: #fff; color: #0b1020;
  padding: 1vh; }
.bdj-join-mini svg { display: block; width: 14vh; height: 14vh; }
.bdj-join-mini div { display: grid; gap: 0.5vh; font-size: 1.9vh; min-width: 0; max-width: 26vh; }
.bdj-display .bdj-url { font-size: 1.9vh; color: #3b4a6b; overflow-wrap: anywhere; user-select: all;
  -webkit-user-select: all; cursor: text; }
.bdj-join-mini .bdj-url { font-size: 1.5vh; }
.bdj-board-wrap { position: relative; min-height: 0; display: flex; justify-content: center; }
.bdj-leaders { width: min(100%, 56vh); min-height: 0; overflow: hidden; }
.bdj-leaders h3 { margin: 0 0 1.2vh; font-size: 2.8vh; }
.bdj-leaders table { width: 100%; border-collapse: collapse; font-size: 2.2vh; font-variant-numeric: tabular-nums; }
.bdj-leaders th { text-align: left; font-size: 1.6vh; color: #9aa6bf; font-weight: 700; padding: 0 0.5vw 0.6vh; }
.bdj-leaders td { padding: 0.7vh 0.5vw; border-top: 1px solid #26314d; white-space: nowrap; }
.bdj-leaders td.bdj-name { max-width: 22vh; overflow: hidden; text-overflow: ellipsis; }
.bdj-leaders .bdj-num { text-align: right; }
.bdj-leaders tr[data-current='true'] td { background: #1f9d55; color: #fff; }
.bdj-leaders p { margin: 0; font-size: 2.2vh; }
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
): () => void {
  const doc = element.ownerDocument;
  const win = doc.defaultView;
  const t: Translate = (key, params) => context.t(key, params);
  const clock = (ms: number) => formatClock(t, context.locale, ms);
  const number = (value: number) => formatNumber(context.locale, value);
  const configuration = configurationOf(context.configuration);
  const panel = panelOf(configuration);
  /** Holes are numbered from 1 in the panel's order (bottom row first, left to right in the presets). */
  const holeNumbers = panel.holes.map((_, index) => number(index + 1));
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
  pairText.append(pairNames, el(doc, 'span', 'bdj-pair-mode bdj-muted', t('bandeja.display.mode')));
  pair.append(pairIcons, pairText);
  const scoreBox = el(doc, 'div', 'bdj-scorebox');
  const score = el(doc, 'span', 'bdj-score');
  score.dataset.testid = 'bandeja-score';
  scoreBox.append(el(doc, 'small', 'bdj-muted', t('bandeja.display.scoreLabel')), score);
  const timeBox = el(doc, 'div', 'bdj-timebox');
  const clockText = el(doc, 'span', 'bdj-clock-text');
  clockText.dataset.testid = 'bandeja-clock';
  const speed = el(
    doc,
    'span',
    'bdj-speed',
    t('bandeja.display.speed', {
      speed: formatNumber(context.locale, configuration.speed, {
        minimumFractionDigits: 1,
        maximumFractionDigits: 2,
      }),
    }),
  );
  speed.dataset.testid = 'bandeja-speed';
  timeBox.append(clockText, speed);
  top.append(pair, scoreBox, timeBox);

  // A column per side: the seat card and the gauge with that end's height.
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
    column.append(card, gauge);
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
    el(doc, 'th', '', t('bandeja.display.colPair')),
    el(doc, 'th', 'bdj-num', t('bandeja.display.colTargets')),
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
  columns.right.append(leaders);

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

  const lower = el(doc, 'div', 'bdj-lower', t('bandeja.display.lowerBar'));
  lower.dataset.testid = 'bandeja-lower';

  const lobbyHint = el(doc, 'div', 'bdj-lobby-hint');
  lobbyHint.dataset.testid = 'bandeja-lobby-hint';

  const result = el(doc, 'div', 'bdj-layer bdj-result');
  result.dataset.testid = 'bandeja-result';
  const resultTitle = el(doc, 'h2');
  const resultScore = el(doc, 'span', 'bdj-result-score');
  const resultTime = el(doc, 'p');
  const resultBack = el(doc, 'p', 'bdj-muted');
  result.append(resultTitle, resultScore, resultTime, resultBack);

  board.append(count, wait, lower, lobbyHint, result);
  boardWrap.append(board);

  const main = el(doc, 'div', 'bdj-main');
  main.append(columns.left, boardWrap, columns.right);
  root.append(top, main);
  element.append(style, root);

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
    view.name.textContent = seat ? seat.nickname : t('bandeja.display.seatFree');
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
  let leadersKey = '';

  function readSnapshot(): void {
    const snapshot = context.getSnapshot();
    if (snapshot.publicState === lastPublic) return;
    lastPublic = snapshot.publicState;
    if (!isPublicState(snapshot.publicState)) return;
    const state = snapshot.publicState;
    latest = state;
    model.push(state, performance.now());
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

    lobbyHint.hidden = !inLobby;
    lobbyHint.textContent = t(
      left && right ? 'bandeja.display.lobbyReady' : 'bandeja.display.lobbyJoin',
    );

    result.hidden = phase !== 'results' || state.result === null;
    if (phase === 'results' && state.result) {
      const done = state.result;
      result.dataset.completed = String(done.completed);
      resultTitle.textContent = t(
        done.completed ? 'bandeja.display.completed' : 'bandeja.display.timeUp',
      );
      resultScore.textContent = t('bandeja.display.targets', {
        score: number(done.score),
        count: done.targetsTotal,
        total: number(done.targetsTotal),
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
    const frame = model.sample(now);
    const state = frame?.state ?? latest;
    if (!state) return;
    const bar = frame?.bar ?? state.bar;
    renderer.draw(
      buildScene({
        panel,
        openSides: configuration.openSides,
        phase: state.phase,
        bar,
        atLimit: state.bar.atLimit,
        ball: frame ? frame.ball : state.ball,
        tick: frame?.tick ?? state.tick,
        target: state.target,
        score: state.score,
        lowerBar: state.lowerBar,
        timeMs: now,
        targetLabel: t('bandeja.display.target'),
        holeNumbers,
      }),
    );
    for (const side of SIDES) {
      const view = seats[side];
      if (view.gauge.hidden) continue;
      const fraction = fractionOf(bar[side]);
      view.gauge.dataset.level = String(fraction);
      view.gaugeFill.style.height = `${String(fraction * 100)}%`;
      // The mark stays inside the gauge at both ends.
      view.gaugeMark.style.bottom = `calc((100% - 1.2vh) * ${String(fraction)})`;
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

  return () => {
    unsubscribe();
    (win ?? window).cancelAnimationFrame(frameId);
    win?.removeEventListener('resize', onResize);
    renderer.destroy();
    style.remove();
    root.remove();
  };
}
