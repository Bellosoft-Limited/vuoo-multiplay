// The Arena big screen: it only shows what the server published and decides nothing. In the lobby the join QR Code
// is large with the two teams and the queue; in a match the board is large with the teams, whose turn it is, the
// queue and the room ranking, and the QR Code stays small for latecomers. Every text goes through `t()` and is set with
// `textContent`.
import { createJoinQr, type ExperienceUiContext } from '@vuoo/experience-sdk/client';

import type { GamePublicState } from '../contracts.js';
import type { Team } from '../rules/board.js';
import { FAST_URGENT_SECONDS } from '../rules/match.js';
import { createArenaPanel } from './components/arena.js';
import { createReactionFeed } from './components/reactions.js';
import { urgentAt } from './components/timer.js';
import { countdownEffect } from './controller-model.js';
import { soundPreference } from './preferences.js';
import { createSound } from './sound.js';
import { el } from './dom.js';

export const DISPLAY_CSS = `
.tcd { position: absolute; inset: 0; overflow: hidden; box-sizing: border-box; padding: 3vh 3vw;
  display: grid; grid-template-rows: auto minmax(0, 1fr); gap: 2vh; color: #f4f6fb; font-weight: 700;
  background: radial-gradient(ellipse 80% 60% at 50% 0%, #1b2744 0%, #0b1020 70%);
  font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; }
.tcd h1, .tcd h2, .tcd p { margin: 0; }
.tcd-muted { color: #9aa6bf; }
.tcd-top { display: flex; justify-content: space-between; align-items: center; gap: 2vw; padding-inline: 3rem; }
.tcd-reaction-feed { position: absolute; top: 12vh; left: 50%; transform: translateX(-50%); z-index: 5;
  display: flex; flex-direction: column; align-items: center; gap: 1.2vh; pointer-events: none; }
.tcd-reaction-chip { display: flex; align-items: center; gap: 1.2vw; margin: 0; padding: .8vh 2vw .8vh 1.4vw;
  border-radius: 3vh; background: #1d2742; border-left: 1vh solid #9aa6bf; font-size: 4vh; font-weight: 800;
  box-shadow: 0 1vh 3vh rgb(0 0 0 / .5); color: #f4f6fb;
  animation: tcd-reaction-pop .35s cubic-bezier(.2, 1.4, .4, 1), tcd-reaction-out .5s ease-in 2.5s forwards; }
.tcd-reaction-chip-X { border-left-color: #4da3ff; }
.tcd-reaction-chip-O { border-left-color: #ff7a59; }
.tcd-reaction-emoji { font-size: 9vh; line-height: 1.05; }
@keyframes tcd-reaction-pop { from { opacity: 0; transform: translateY(-2vh) scale(.5); } }
@keyframes tcd-reaction-out { to { opacity: 0; transform: translateY(-1vh); } }
@media (prefers-reduced-motion: reduce) { .tcd-reaction-chip { animation: none; } }
.tcd-sound { font: inherit; font-size: 2vh; color: inherit; background: rgb(255 255 255 / .12); border: 0;
  border-radius: 999px; padding: .6vh 1.4vw; cursor: pointer; }
.tcd-timer { font-size: 3vh; font-variant-numeric: tabular-nums; }
.tcd-timer-urgent { color: #ff6b6b; }
.tcd-title { font-size: 4vh; }
.tcd-status { font-size: 3vh; text-align: center; }
.tcd-status-block { display: grid; gap: .4vh; justify-items: end; }
.tcd-body { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr) minmax(0, 1fr); gap: 3vw;
  align-items: center; min-height: 0; }
.tcd-lobby { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
.tcd-team { display: grid; gap: 1vh; align-content: start; padding: 2vh 2vw; border-radius: 2vh;
  background: rgb(255 255 255 / .07); border-top: .6vh solid; }
.tcd-team-X { border-color: #4da3ff; }
.tcd-team-O { border-color: #ff7a59; }
.tcd-team-header { display: flex; align-items: center; justify-content: center; gap: 1vw; flex-wrap: wrap; }
.tcd-team-mark { font-size: 5vh; font-weight: 900; line-height: 1; }
.tcd-team-X .tcd-team-mark { color: #4da3ff; }
.tcd-team-O .tcd-team-mark { color: #ff7a59; }
.tcd-team-winner { box-shadow: 0 0 0 .5vh #ffd44d; }
.tcd-players { gap: 1vh; }
.tcd-player { display: flex; align-items: center; justify-content: center; gap: .8vw; flex-wrap: wrap;
  padding: .6vh 1vw; border-radius: 1vh; }
.tcd-badge { font-size: 2vh; padding: .2vh .8vw; border-radius: 999px; background: rgb(255 255 255 / .14); }
.tcd-badge-win { background: #ffd44d; color: #1b1b1b; }
.tcd-badge-off { background: rgb(255 107 107 / .3); }
.tcd-facts { margin: 0; padding: 1vh 0 0; list-style: none; display: grid; gap: .5vh; font-size: 2.3vh;
  color: #c3cde3; text-align: center; border-top: 1px solid rgb(255 255 255 / .15); }
.tcd-team h2 { font-size: 3.2vh; }
.tcd-team-X h2 { color: #4da3ff; }
.tcd-team-O h2 { color: #ff7a59; }
.tcd-team ul { margin: 0; padding: 0; list-style: none; display: grid; gap: .6vh; font-size: 3vh; }
.tcd-team .tcd-facts { font-size: 2.3vh; }
.tcd-turn { font-weight: 900; }
.tcd-turn-active { outline: .5vh solid #ffd44d; }
.tcd-board { display: grid; gap: 1vh; width: min(100%, 70vh); aspect-ratio: 1; justify-self: center; }
.tcd-cell { display: grid; place-items: center; border-radius: 1.5vh; background: rgb(255 255 255 / .09);
  font-size: 9vh; font-weight: 900; line-height: 1; }
.tcd-cell-X { color: #4da3ff; }
.tcd-cell-O { color: #ff7a59; }
.tcd-cell-win { background: rgb(255 212 77 / .3); }
.tcd-cell-vanishing { opacity: .45; }
.tcd-side { display: grid; gap: 2vh; justify-items: center; align-content: center; text-align: center; }
.tcd-body:not(.tcd-lobby) > .tcd-side { justify-items: stretch; }
.tcd-body:not(.tcd-lobby) > .tcd-side .tcd-qr { justify-self: center; }
.tcd-qr { background: #fff; border-radius: 2vh; padding: 1.5vh; }
.tcd-qr-large svg { width: min(38vh, 30vw); height: auto; display: block; }
.tcd-qr-small svg { width: 14vh; height: auto; display: block; }
.tcd-code { font-size: 3.2vh; letter-spacing: .1em; }
.tcd-banner { font-size: 5vh; text-align: center; color: #ffd44d; }
.tcd .vm-arena { font-size: 2.6vh; }
.tcd .vm-arena h4 { font-size: 2.8vh; }
`;

const TEAMS: readonly Team[] = ['X', 'O'];

/** The side panel of a team: its players (turn, wins, bot, offline), the marks it has on the board and its streak. */
function teamCard(
  doc: Document,
  state: GamePublicState,
  team: Team,
  t: ExperienceUiContext<GamePublicState>['t'],
): HTMLElement {
  const won = state.phase === 'finished' && state.winner?.team === team;
  const card = el(doc, 'section', `tcd-team tcd-team-${team}${won ? ' tcd-team-winner' : ''}`);
  const header = el(doc, 'div', 'tcd-team-header');
  header.append(
    el(doc, 'span', 'tcd-team-mark', team),
    el(doc, 'h2', '', t(`tictaccrazy.lobby.side${team}`)),
  );
  if (won)
    header.append(el(doc, 'span', 'tcd-badge tcd-badge-win', t('tictacarena.display.winning')));
  card.append(header);

  const list = el(doc, 'ul', 'tcd-players');
  state.players.forEach((player, index) => {
    if (player.side !== team) return;
    const item = el(
      doc,
      'li',
      `tcd-player${state.turn === index ? ' tcd-turn tcd-turn-active' : ''}`,
    );
    item.append(
      el(
        doc,
        'span',
        'tcd-player-name',
        player.bot ? `${player.nickname} ${t('tictaccrazy.lobby.bot.label')}` : player.nickname,
      ),
    );
    const wins = state.arena?.wins[index] ?? 0;
    if (wins > 0) {
      item.append(
        el(doc, 'span', 'tcd-badge tcd-player-wins', t('tictaccrazy.arena.wins', { count: wins })),
      );
    }
    if (!player.online && !player.bot) {
      item.append(el(doc, 'span', 'tcd-badge tcd-badge-off', t('tictacarena.display.offline')));
    }
    list.append(item);
  });
  card.append(list);

  // What the team has right now: marks on the board, moves left under a limit and the streak at the table.
  const facts = el(doc, 'ul', 'tcd-facts');
  const marks = state.phase === 'lobby' ? 0 : state.board.filter((mark) => mark === team).length;
  if (state.phase !== 'lobby') {
    facts.append(el(doc, 'li', 'tcd-fact-marks', t('tictacarena.display.marks', { count: marks })));
  }
  if (state.movesLeft) {
    facts.append(
      el(
        doc,
        'li',
        'tcd-fact-moves',
        t('tictacarena.display.movesLeft', { count: state.movesLeft[team] }),
      ),
    );
  }
  const streak = state.arena?.streak[team] ?? 0;
  if (streak > 0) {
    facts.append(
      el(doc, 'li', 'tcd-fact-streak', t('tictacarena.display.streak', { count: streak })),
    );
  }
  if (facts.childElementCount > 0) card.append(facts);
  return card;
}

function board(doc: Document, state: GamePublicState): HTMLElement {
  const grid = el(doc, 'div', 'tcd-board');
  grid.style.gridTemplateColumns = `repeat(${String(state.size)}, 1fr)`;
  const won = new Set(state.winner?.cells ?? []);
  state.board.forEach((mark, at) => {
    const cell = el(doc, 'div', 'tcd-cell', mark ?? '');
    if (mark) cell.classList.add(`tcd-cell-${mark}`);
    if (won.has(at)) cell.classList.add('tcd-cell-win');
    if (state.vanishing === at) cell.classList.add('tcd-cell-vanishing');
    grid.append(cell);
  });
  return grid;
}

function joinBlock(
  doc: Document,
  context: ExperienceUiContext<GamePublicState>,
  size: 'large' | 'small',
): HTMLElement | null {
  const { join, t } = context;
  if (!join) return null;
  const block = el(doc, 'div', 'tcd-side');
  block.dataset['testid'] = 'tictacarena-join';
  if (size === 'large') block.append(el(doc, 'h2', '', t('tictacarena.display.joinTitle')));
  const qr = el(doc, 'div', `tcd-qr tcd-qr-${size}`);
  qr.append(createJoinQr(doc, join.url, t('tictacarena.display.joinLabel', { url: join.url })));
  block.append(qr);
  if (size === 'large') {
    block.append(
      el(doc, 'p', 'tcd-code', t('tictacarena.display.code', { code: join.publicCode })),
    );
  }
  return block;
}

/** Whose turn it is, or how the match ended; empty text when nothing is going on. */
function headline(state: GamePublicState, t: ExperienceUiContext<GamePublicState>['t']): string {
  if (state.phase === 'lobby') {
    return state.startRefusal
      ? t(`tictaccrazy.lobby.${state.startRefusal}`)
      : t('tictaccrazy.lobby.ready');
  }
  if (state.phase === 'finished') {
    if (state.draw) {
      return t(
        state.endedBy === 'repetition'
          ? 'tictaccrazy.game.repetitionMatchDraw'
          : 'tictaccrazy.game.matchDraw',
      );
    }
    if (state.winner) {
      return t(
        state.endedBy === 'limit' ? 'tictaccrazy.game.limitWin' : 'tictaccrazy.game.matchWin',
        {
          team: state.winner.team,
        },
      );
    }
    return '';
  }
  const mover = state.turn === null ? undefined : state.players[state.turn];
  return mover ? t('tictacarena.display.turn', { name: mover.nickname }) : '';
}

/** Seconds left to show: the turn countdown or the wait for the next match; `null` when no clock runs. */
export function secondsLeft(state: GamePublicState, elapsedMs: number): number | null {
  if (state.turnEndsInMs === null || state.phase === 'lobby') return null;
  return Math.max(0, Math.ceil((state.turnEndsInMs - elapsedMs) / 1000));
}

function timerText(
  state: GamePublicState,
  seconds: number,
  t: ExperienceUiContext<GamePublicState>['t'],
): string {
  return t(state.phase === 'finished' ? 'tictaccrazy.game.nextIn' : 'tictaccrazy.game.timeLeft', {
    seconds,
  });
}

/** The screen for one public state. */
export function renderDisplay(
  doc: Document,
  context: ExperienceUiContext<GamePublicState>,
  state: GamePublicState | null,
  /** The sound switch of this screen; without it the screen has no button. */
  sound?: { enabled: boolean; onChange: (enabled: boolean) => void },
): HTMLElement {
  const { t } = context;
  const root = el(doc, 'main', 'tcd');
  root.dataset['testid'] = 'tictacarena-display';
  if (!state) {
    root.append(el(doc, 'p', 'tcd-status tcd-muted', t('tictacarena.display.connecting')));
    return root;
  }
  const top = el(doc, 'header', 'tcd-top');
  top.append(el(doc, 'h1', 'tcd-title', t('tictacarena.catalog.title')));
  const status = el(doc, 'div', 'tcd-status-block');
  status.append(el(doc, 'p', 'tcd-status', headline(state, t)));
  const seconds = secondsLeft(state, 0);
  if (seconds !== null) {
    const timer = el(doc, 'p', 'tcd-timer tcd-muted', timerText(state, seconds, t));
    timer.dataset['testid'] = 'tictacarena-timer';
    status.append(timer);
  }
  top.append(status);
  if (sound) {
    const toggle = el(
      doc,
      'button',
      'tcd-sound',
      t(sound.enabled ? 'tictacarena.display.soundOn' : 'tictacarena.display.soundOff'),
    );
    toggle.type = 'button';
    toggle.setAttribute('aria-pressed', String(sound.enabled));
    toggle.addEventListener('click', () => {
      sound.onChange(!sound.enabled);
    });
    top.append(toggle);
  }
  root.append(top);

  const body = el(doc, 'div', `tcd-body${state.phase === 'lobby' ? ' tcd-lobby' : ''}`);
  const arenaPanel = createArenaPanel(doc, state, t);
  if (state.phase === 'lobby') {
    const qr = joinBlock(doc, context, 'large');
    const column = el(doc, 'div', 'tcd-side');
    column.append(...TEAMS.map((team) => teamCard(doc, state, team, t)));
    if (arenaPanel) column.append(arenaPanel);
    if (qr) body.append(qr);
    body.append(column);
  } else {
    const left = el(doc, 'div', 'tcd-side');
    left.append(teamCard(doc, state, 'X', t));
    const right = el(doc, 'div', 'tcd-side');
    right.append(teamCard(doc, state, 'O', t));
    const small = joinBlock(doc, context, 'small');
    if (arenaPanel) right.append(arenaPanel);
    if (small) right.append(small);
    body.append(left, board(doc, state), right);
  }
  root.append(body);
  return root;
}

/** Mounts the screen and draws it again with every new state; returns what stops it. */
export function mountArenaDisplay(
  element: HTMLElement,
  context: ExperienceUiContext<GamePublicState>,
): () => void {
  const doc = element.ownerDocument;
  const style = el(doc, 'style', '', DISPLAY_CSS);
  // The big screen is the room's clock: it ticks the last seconds of every move, and its sound is its own switch (a
  // browser also waits for a click before it lets a page make sound).
  const soundSetting = soundPreference(doc);
  let soundOn = soundSetting.get();
  const sound = createSound(doc);
  // The reactions of the players show large on the big screen; their feed lives outside the redrawn screen.
  const reactions = createReactionFeed(doc, 'tcd');
  // The server sends the time left at publication; the screen counts it down between states.
  let receivedAt = Date.now();
  let lastState: GamePublicState | null = null;
  let tickedSecond: number | null = null;
  const draw = () => {
    const state = context.getSnapshot().publicState;
    if (state !== lastState) {
      lastState = state;
      receivedAt = Date.now();
    }
    reactions.update(state, context.t);
    element.replaceChildren(
      style,
      renderDisplay(doc, context, state, {
        enabled: soundOn,
        onChange: (enabled) => {
          soundOn = enabled;
          soundSetting.set(enabled);
          // Switching on is a click: the moment the browser lets the page start its audio.
          if (enabled) sound.play([]);
          draw();
        },
      }),
      reactions.node,
    );
  };
  draw();
  const stop = context.subscribe(draw);
  const tick = setInterval(() => {
    const state = lastState;
    const timer = element.querySelector('.tcd-timer');
    if (!state || !timer) return;
    const seconds = secondsLeft(state, Date.now() - receivedAt);
    if (seconds === null) return;
    timer.textContent = timerText(state, seconds, context.t);
    const urgent = urgentAt(state.turnSeconds, FAST_URGENT_SECONDS);
    timer.classList.toggle('tcd-timer-urgent', state.phase === 'playing' && seconds <= urgent);
    if (!soundOn || state.phase !== 'playing') return;
    // A later move starts again from a higher number; a state republished in the same move must not tick twice.
    if (tickedSecond !== null && seconds > tickedSecond) tickedSecond = null;
    if (seconds === tickedSecond) return;
    tickedSecond = seconds;
    const effect = countdownEffect(seconds, urgent);
    if (effect) sound.play([effect]);
  }, 250);
  return () => {
    clearInterval(tick);
    stop();
    reactions.dispose();
    element.replaceChildren();
  };
}
