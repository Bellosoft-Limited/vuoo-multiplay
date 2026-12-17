// The match screen: headline, team, turn timer, board and, for the game host, restart and back to the lobby.
import type { GamePublicState, Hint } from '../../contracts.js';
import { button } from '../components/button.js';
import { createBoard } from '../components/board.js';
import { createGhostBoard } from '../components/ghost-board.js';
import { createMovesLeft } from '../components/moves-left.js';
import { createArenaPanel } from '../components/arena.js';
import { createScoreboard } from '../components/scoreboard.js';
import { createToggle } from '../components/toggle.js';
import { icon, teamMark } from '../components/icons.js';
import { NEXT_MATCH_MS, SERIES_MAX_MATCHES, SERIES_WINS } from '../../rules/series.js';
import type { Team } from '../../contracts.js';
import { createTimer, urgentAt, type Timer } from '../components/timer.js';
import type { Selection } from '../controller-model.js';
import { el } from '../dom.js';
import { winLengthFor } from '../../rules/board.js';
import { marksPerTeam } from '../../rules/ghost.js';
import { FAST_URGENT_SECONDS, TURN_MS } from '../../rules/match.js';
import { createPowersPanel } from '../components/powers.js';
import type { Actions, PowerPick, Translate } from '../types.js';

export const MATCH_CSS = `
.vm-win-length { margin: 0; color: var(--vm-text-muted); font-size: 1.15rem; font-weight: 600; }
.vm-host-controls { display: flex; flex-wrap: wrap; justify-content: center; gap: .75rem; }
.vm-match { display: grid; justify-items: center; gap: 1rem; width: min(100%, 36rem); }
.vm-match-head, .vm-match-foot, .vm-match-extra { display: flex; flex-direction: column; align-items: center; gap: 1rem;
  min-width: 0; max-width: 100%; width: 100%; }
.vm-match-extra { gap: .5rem; }
.vm-match-board { display: grid; grid-template-columns: minmax(0, 1fr); justify-items: center; width: 100%; }
.vm-me-line { display: none; margin: 0; font-weight: 800; }
.vm-match-foot { flex-direction: row; flex-wrap: wrap; justify-content: center; gap: .5rem; }
.vm-match-foot .vm-toggle-chip { padding: .5rem .75rem; }
.vm-match-foot .vm-toggle-chip[data-short]::after { content: attr(data-short); }
.vm-match-foot .vm-toggle-chip > span { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.vm-match-foot .vm-toggle-chip .vm-icon { width: 1.5rem; height: 1.5rem; }
.vm-match .vm-match-team { display: none; }

/* The turn banner: the team of the turn fills it; gold when somebody won. */
.vm-banner { --vm-banner-bg: var(--vm-banner-x); --vm-banner-edge: var(--vm-banner-x-edge); display: flex; flex-wrap: wrap;
  align-items: center; justify-content: center; gap: .75rem 1rem; width: 100%; padding: .75rem 1.5rem; border-radius: 1.5rem;
  background: var(--vm-banner-bg); color: var(--vm-on-banner); box-shadow: 0 .375rem 0 var(--vm-banner-edge); text-align: center; }
.vm-banner-O { --vm-banner-bg: var(--vm-banner-o); --vm-banner-edge: var(--vm-banner-o-edge); }
.vm-banner-neutral { --vm-banner-bg: var(--vm-raised); --vm-banner-edge: var(--vm-edge); color: var(--vm-text); }
.vm-banner-win { --vm-banner-bg: var(--vm-gold); --vm-banner-edge: var(--vm-gold-edge); color: var(--vm-on-gold); }
.vm-banner .vm-headline { font-size: clamp(1.75rem, 6vw, 2.5rem); font-weight: 900; text-transform: uppercase; letter-spacing: .01em; }
.vm-banner .vm-team-mark { width: 2.5rem; height: 2.5rem; padding: .375rem; border-radius: .625rem; background: #fff; }
.vm-banner .vm-icon { width: 2.5rem; height: 2.5rem; }
.vm-banner .vm-timer { color: var(--vm-on-banner); }

.vm-score, .vm-moves { background: var(--vm-surface); }
.vm-moves { font-size: 1.05rem; }

/* Team panels (wide screens only): the roster, the series, the moves left and the marks of one team. */
.vm-team-panel { display: flex; flex-direction: column; gap: .75rem; padding: 1rem; border-radius: 1.5rem;
  background: var(--vm-surface); box-shadow: inset 0 0 0 2px var(--vm-border); }
.vm-team-panel-X { background: color-mix(in srgb, var(--vm-banner-x) 22%, var(--vm-surface)); }
.vm-team-panel-O { background: color-mix(in srgb, var(--vm-banner-o) 18%, var(--vm-surface)); }
.vm-team-panel-active { box-shadow: inset 0 0 0 3px var(--team-color), 0 0 1.5rem color-mix(in srgb, var(--team-color) 45%, transparent); }
.vm-team-panel-win { box-shadow: inset 0 0 0 3px var(--vm-gold), 0 0 1.5rem color-mix(in srgb, var(--vm-gold) 50%, transparent); }
.vm-team-panel-X { --team-color: var(--vm-stripe-x); }
.vm-team-panel-O { --team-color: var(--vm-stripe-o); }
.vm-team-head { display: flex; align-items: center; gap: .75rem; }
.vm-team-head .vm-team-mark { width: 3.25rem; height: 3.25rem; padding: .5rem; border-radius: .875rem; background: #fff; }
.vm-team-head h3 { margin: 0; font-size: 1.75rem; font-weight: 900; flex: 1; }
.vm-pill { padding: .125rem .625rem; border-radius: 999px; font-size: .75rem; font-weight: 800; text-transform: uppercase;
  letter-spacing: .03em; background: var(--vm-press); color: var(--vm-text-muted); }
.vm-pill-you { background: var(--team-color); color: var(--vm-on-banner); }
.vm-note { display: flex; align-items: center; gap: .5rem; margin: auto 0 0; padding: .625rem .75rem; border-radius: .875rem;
  background: color-mix(in srgb, var(--vm-bg) 55%, transparent); color: var(--vm-text-muted); font-weight: 700; font-size: .95rem; }
.vm-note .vm-icon { color: var(--vm-gold); }
.vm-series-label { margin: 0; color: var(--vm-text-muted); font-weight: 700; font-size: 1rem; white-space: nowrap; }
.vm-match .vm-muted { font-size: 1.1rem; }
.vm-match .vm-ranking, .vm-match .vm-ranking li { font-size: 1.15rem; }
.vm-series-row { grid-area: info; justify-self: start; align-self: center; display: flex; align-items: center; gap: .75rem; }
.vm-roster { margin: 0; padding: 0; list-style: none; display: grid; gap: .5rem; }
.vm-roster li { display: flex; align-items: center; gap: .625rem; padding: .625rem .75rem; border-radius: .875rem;
  background: color-mix(in srgb, var(--vm-bg) 55%, transparent); font-weight: 800; font-size: 1.15rem; }
.vm-roster li::before { content: attr(data-initial); display: grid; place-items: center; width: 2.25rem; height: 2.25rem;
  flex: none; border-radius: 50%; background: var(--team-color); color: var(--vm-on-banner); font-size: 1rem; }
.vm-roster li[data-bot]::before { content: '🤖'; background: var(--team-color); font-size: .95rem; }
.vm-roster li .vm-pill { margin-left: auto; }
.vm-roster li[data-playing] { background: #fff; color: #0f172a; }
.vm-roster li[data-playing] .vm-pill { background: var(--team-color); color: var(--vm-on-banner); }
.vm-roster li .vm-icon { color: var(--vm-gold); width: 1.5rem; height: 1.5rem; margin-left: auto; }
.vm-stat { display: grid; gap: .5rem; padding: .75rem; border-radius: .875rem; background: color-mix(in srgb, var(--vm-bg) 55%, transparent); }
.vm-stat-row { display: flex; align-items: center; justify-content: space-between; gap: .5rem; font-weight: 700; color: var(--vm-text-muted); }
.vm-stat-value { font-size: 1.5rem; font-weight: 900; color: var(--vm-text); font-variant-numeric: tabular-nums; }
.vm-dots { display: flex; gap: .375rem; }
.vm-dot { width: .875rem; height: .875rem; border-radius: 50%; background: var(--vm-press); }
.vm-dot-on { background: var(--team-color); }
.vm-bar { height: .5rem; border-radius: 999px; background: var(--vm-press); overflow: hidden; }
.vm-bar > span { display: block; height: 100%; border-radius: inherit; background: var(--team-color); }

/* The host's menu and the end-of-match buttons. */
.vm-host-menu { position: relative; }
.vm-host-menu > summary { list-style: none; cursor: pointer; display: inline-flex; align-items: center; gap: .5rem;
  padding: .5rem .875rem; border-radius: .875rem; background: var(--vm-raised); box-shadow: inset 0 0 0 2px var(--vm-border); font-weight: 700; }
.vm-host-menu > summary::-webkit-details-marker { display: none; }
.vm-host-menu[open] .vm-host-controls { position: absolute; top: calc(100% + .5rem); right: 0; z-index: 6; flex-direction: column;
  align-items: stretch; min-width: 15rem; padding: .75rem; border-radius: 1rem; background: var(--vm-surface);
  box-shadow: 0 0 0 2px var(--vm-border), 0 1rem 2rem var(--vm-shadow); }
.vm-host-controls .vm-btn { display: inline-flex; align-items: center; justify-content: center; gap: .5rem; }
.vm-host-end { display: flex; flex-wrap: wrap; justify-content: center; gap: .75rem; }
.vm-host-end .vm-btn-go { font-size: 1.25rem; }

/* Light confetti when a team wins; reduced motion draws none. */
.vm-confetti { position: fixed; inset: 0; z-index: 4; overflow: hidden; pointer-events: none; }
.vm-confetti i { position: absolute; top: -1rem; left: var(--x); width: .5rem; height: .875rem; background: var(--c); opacity: .9;
  animation: vm-confetti 3.2s linear var(--d) infinite; }
@keyframes vm-confetti { to { transform: translateY(105vh) rotate(540deg); } }
@media (prefers-reduced-motion: reduce) { .vm-confetti { display: none; } }

/* A phone: the board fits the width and my turn takes the colour of my team. */
@media (max-width: 61.99rem) {
  .vm-banner { flex-direction: column; gap: .5rem; padding: .5rem 1rem 1rem; box-shadow: none; background: none; color: var(--vm-text); }
  .vm-banner .vm-headline { color: var(--vm-banner-bg); }
  .vm-banner-win { background: var(--vm-gold); box-shadow: 0 .375rem 0 var(--vm-gold-edge); }
  .vm-banner-win .vm-headline { color: var(--vm-on-gold); }
  .vm-banner-neutral .vm-headline { color: var(--vm-text); }
  .vm-banner .vm-timer { color: var(--vm-banner-bg); }
  .vm-banner .vm-timer-urgent { color: var(--vm-danger); }
  .vm-banner .vm-team-mark, .vm-banner .vm-icon { display: none; }
  .vm-root.vm-turn-me { background: linear-gradient(180deg, var(--me-deep), var(--vm-bg) 85%); }
  .vm-root.vm-turn-me .vm-banner .vm-headline, .vm-root.vm-turn-me .vm-banner .vm-timer { color: #fff; }
  .vm-root.vm-turn-me.vm-me-X { --me-deep: #0c4a6e; }
  .vm-root.vm-turn-me.vm-me-O { --me-deep: #7c2d12; }
  .vm-match { width: 100%; grid-template-columns: minmax(0, 1fr); }
  .vm-match-foot { order: -1; justify-content: flex-end; }
  .vm-match-foot .vm-me-line { display: block; margin-right: auto; }
  .vm-match-foot .vm-toggle-chip[data-short]::after { content: none; }
  .vm-match-head { flex-direction: row; flex-wrap: wrap; justify-content: center; }
  .vm-match-head > .vm-banner { flex: 1 1 100%; }
  .vm-match-extra { width: auto; flex-direction: row; flex-wrap: wrap; justify-content: center; }
  .vm-match-extra .vm-team-note { display: none; }
  .vm-match-end { order: 0; display: flex; justify-content: center; }
  .vm-match-board .vm-board { width: 100%; padding: .625rem; gap: .375rem; }
}
/* A wide screen: banner on top, a panel per team on each side of the board. */
@media (min-width: 62rem) {
  .vm-match { width: min(100%, 92rem); grid-template-columns: minmax(15rem, 21rem) minmax(0, 1fr) minmax(15rem, 21rem);
    grid-template-areas: "info head tools" "teamx board teamo" ". extra ." ". end ."; column-gap: 1.5rem; row-gap: 1rem; align-items: start; justify-items: stretch; }
  .vm-match-head { display: contents; }
  .vm-banner { grid-area: head; width: auto; justify-self: center; min-width: min(100%, 26rem); flex-wrap: nowrap; }
  .vm-banner .vm-headline { font-size: clamp(1.5rem, 2.4vw, 2.25rem); }
  .vm-match-extra { grid-area: extra; align-items: center; }
  .vm-match-extra .vm-moves, .vm-match-extra .vm-team-note { display: none; }
  .vm-match-foot { grid-area: tools; justify-self: end; align-self: center; flex-wrap: nowrap; }
  .vm-match-board { grid-area: board; align-self: center; }
  .vm-match-board .vm-board { width: min(100%, 46rem, calc(100vh - 21rem)); }
  .vm-match { align-items: stretch; }
  .vm-match-board { align-self: center; }
  .vm-match-head > .vm-series-row { grid-column: auto; }
  .vm-match .vm-match-team { display: flex; }
  .vm-match-team-X { grid-area: teamx; }
  .vm-match-team-O { grid-area: teamo; }
  .vm-match-end { grid-area: end; justify-self: center; }
}
`;

export interface MatchOptions {
  state: GamePublicState;
  myIndex: number;
  isPlayer: boolean;
  isHost: boolean;
  animate: boolean;
  /** The entry (push game) or the cell (Ghost game) selected before the redraw. */
  selection: Selection | number | null;
  /** The player's own preview preference, and what to do when they change it. */
  preview: { enabled: boolean; onChange: (enabled: boolean) => void };
  /** Whether the letters of the rows and the numbers of the columns are drawn around the board. */
  coordinates: { enabled: boolean; onChange: (enabled: boolean) => void };
  /** The player's own sound preference, and what to do when they change it. */
  sound: { enabled: boolean; onChange: (enabled: boolean) => void };
  /** The host menu is redrawn with every state: whether it is open is kept by the caller. */
  hostMenu: { open: boolean; onToggle: (open: boolean) => void };
  /** The move the player or their partner pointed at for this turn. */
  hint: Hint | null;
  /** Powers game: the power this player is aiming, with the targets picked; `null` when not aiming. */
  powerPick: PowerPick | null;
  t: Translate;
  actions: Actions;
}

/** What the two boards share: the screen asks for the selection, the preview and the keys without knowing which. */
export interface BoardLike {
  node: HTMLElement;
  selection(): Selection | number | null;
  setPreview(on: boolean): void;
  handleKey(event: KeyboardEvent): boolean;
}

export interface Match {
  nodes: HTMLElement[];
  board: BoardLike;
  /** Absent when the match has no running turn (finished). */
  timer: Timer | null;
}

function headline(options: MatchOptions): string {
  const { state, myIndex, t } = options;
  const me = state.players[myIndex];
  if (state.series?.over && !state.series.champion) return t('tictaccrazy.game.seriesDraw');
  if (state.draw) {
    const replayed = Boolean(state.series ?? state.arena);
    if (state.endedBy === 'repetition') {
      return t(
        replayed ? 'tictaccrazy.game.repetitionMatchDraw' : 'tictaccrazy.game.repetitionDraw',
      );
    }
    return t(replayed ? 'tictaccrazy.game.matchDraw' : 'tictaccrazy.game.draw');
  }
  if (state.winner) {
    const team = state.winner.team;
    if (state.series?.champion) return t('tictaccrazy.game.seriesWin', { team });
    if (state.endedBy === 'limit') return t('tictaccrazy.game.limitWin', { team });
    return t(state.series || state.arena ? 'tictaccrazy.game.matchWin' : 'tictaccrazy.game.win', {
      team,
    });
  }
  if (options.isPlayer && me && me.side === null) return t('tictaccrazy.game.watching');
  if (state.phase === 'playing' && myIndex >= 0 && state.turn === myIndex) {
    return t('tictaccrazy.game.yourTurn');
  }
  const mover = state.turn === null ? undefined : state.players[state.turn];
  const name = mover
    ? `${mover.nickname}${mover.bot ? ` ${t('tictaccrazy.lobby.bot.label')}` : ''}`
    : '';
  return t('tictaccrazy.game.turnOf', { nickname: name });
}

/** The cells a power can take now: rival marks to remove; for a swap, marks that differ from the one already picked. */
function pickableCells(
  state: GamePublicState,
  side: GamePublicState['players'][number]['side'],
  aiming: PowerPick,
): number[] {
  const marked = state.board.flatMap((mark, at) => (mark ? [at] : []));
  if (aiming.power === 'remove') return marked.filter((at) => state.board[at] !== side);
  if (aiming.power !== 'swap') return [];
  const [first] = aiming.cells;
  return first === undefined
    ? marked
    : marked.filter((at) => at !== first && state.board[at] !== state.board[first]);
}

/** The team that holds the turn (the banner takes its colour), or `null` when nobody does. */
function turnTeam(state: GamePublicState): Team | null {
  if (state.phase !== 'playing' || state.turn === null) return null;
  return state.players[state.turn]?.side ?? null;
}

/** The side card of one team: roster, series wins, moves left and marks on the board. Wide screens only (CSS). */
function teamPanel(doc: Document, team: Team, options: MatchOptions): HTMLElement {
  const { state, myIndex, t } = options;
  const holdsTurn = turnTeam(state) === team;
  const won = state.winner?.team === team || state.series?.champion === team;
  const panel = el(
    doc,
    'section',
    `vm-match-team vm-match-team-${team} vm-team-panel vm-team-panel-${team}${
      won ? ' vm-team-panel-win' : holdsTurn ? ' vm-team-panel-active' : ''
    }`,
  );
  panel.setAttribute('aria-label', t(`tictaccrazy.lobby.side${team}`));
  const head = el(doc, 'div', 'vm-team-head');
  head.append(teamMark(doc, team), el(doc, 'h3', '', t(`tictaccrazy.lobby.side${team}`)));
  if (state.players[myIndex]?.side === team) {
    head.append(el(doc, 'span', 'vm-pill vm-pill-you', t('tictaccrazy.game.youTag')));
  }
  panel.append(head);
  const roster = el(doc, 'ul', 'vm-roster');
  state.players.forEach((player, index) => {
    if (player.side !== team) return;
    const item = el(doc, 'li', '', player.nickname);
    item.dataset.initial = player.bot
      ? ''
      : (player.nickname.trim().charAt(0) || '?').toUpperCase();
    if (player.bot) item.dataset.bot = '';
    if (holdsTurn && state.turn === index) {
      item.dataset.playing = '';
      item.append(el(doc, 'span', 'vm-pill', t('tictaccrazy.game.playingTag')));
    } else if (player.bot && player.level) {
      item.append(el(doc, 'span', 'vm-pill', t(`tictaccrazy.lobby.bot.level.${player.level}`)));
    }
    if (won) item.append(icon(doc, 'crown'));
    roster.append(item);
  });
  panel.append(roster);
  const stat = (label: string, value: string, extra?: HTMLElement): HTMLElement => {
    const node = el(doc, 'div', 'vm-stat');
    const row = el(doc, 'div', 'vm-stat-row');
    row.append(el(doc, 'span', '', label));
    if (value) row.append(el(doc, 'span', 'vm-stat-value', value));
    if (extra) row.append(extra);
    node.append(row);
    return node;
  };
  if (state.series) {
    const dots = el(doc, 'span', 'vm-dots');
    for (let at = 0; at < SERIES_WINS; at += 1) {
      dots.append(el(doc, 'span', `vm-dot${at < state.series.wins[team] ? ' vm-dot-on' : ''}`));
    }
    panel.append(stat(t('tictaccrazy.game.panel.seriesWins'), '', dots));
  }
  if (state.movesLeft && state.moveLimit) {
    const left = state.movesLeft[team];
    const moves = stat(t('tictaccrazy.game.movesLeft.label'), String(left));
    const bar = el(doc, 'div', 'vm-bar');
    const fill = el(doc, 'span');
    fill.style.width = `${String(Math.round((left / state.moveLimit) * 100))}%`;
    bar.append(fill);
    moves.append(bar);
    panel.append(moves);
  }
  panel.append(
    stat(
      t('tictaccrazy.game.panel.marks'),
      String(state.board.filter((mark) => mark === team).length),
    ),
  );
  const note = el(doc, 'p', 'vm-note');
  note.append(
    icon(doc, 'star'),
    t('tictaccrazy.game.winLength', { length: winLengthFor(state.size) }),
  );
  panel.append(note);
  return panel;
}

/** A few pieces of paper falling: purely decorative, hidden for reduced motion. */
function confetti(doc: Document): HTMLElement {
  const layer = el(doc, 'div', 'vm-confetti');
  layer.setAttribute('aria-hidden', 'true');
  const colours = ['#fbbf24', '#38bdf8', '#fb923c', '#4ade80', '#f472b6', '#fff'];
  for (let at = 0; at < 24; at += 1) {
    const piece = el(doc, 'i');
    piece.style.setProperty('--x', `${String((at * 37) % 100)}%`);
    piece.style.setProperty('--d', `${String(((at * 13) % 30) / 10 - 3)}s`);
    piece.style.setProperty('--c', colours[at % colours.length] ?? '#fff');
    layer.append(piece);
  }
  return layer;
}

export function renderMatch(doc: Document, options: MatchOptions): Match {
  const { state, myIndex, t } = options;
  const me = state.players[myIndex];
  const myTurn = state.phase === 'playing' && myIndex >= 0 && state.turn === myIndex;
  const finished = state.phase === 'finished';
  const won = state.winner !== null || state.series?.champion != null;

  // The banner: the headline and the countdown, in the colour of the team of the turn (gold for a win).
  const banner = el(
    doc,
    'div',
    `vm-banner ${
      won
        ? 'vm-banner-win'
        : turnTeam(state)
          ? `vm-banner-${turnTeam(state) ?? 'X'}`
          : 'vm-banner-neutral'
    }`,
  );
  const mark = won
    ? icon(doc, 'trophy')
    : turnTeam(state)
      ? teamMark(doc, turnTeam(state) ?? 'X')
      : null;
  if (mark) banner.append(mark);
  banner.append(el(doc, 'p', 'vm-headline', headline(options)));

  // What goes under the banner: who I am, the rules in a line, the series, the arena, the hint and the powers.
  const info: HTMLElement[] = [];
  if (me?.side) {
    info.push(el(doc, 'p', 'vm-muted vm-team-note', t('tictaccrazy.game.team', { team: me.side })));
  }
  info.push(
    el(
      doc,
      'p',
      'vm-win-length',
      t('tictaccrazy.game.winLength', { length: winLengthFor(state.size) }),
    ),
  );
  if (state.game === 'ghost') {
    info.push(
      el(
        doc,
        'p',
        'vm-win-length',
        t('tictaccrazy.game.keeps', { count: marksPerTeam(state.size) }),
      ),
    );
  }
  const score = state.series ? createScoreboard(doc, state.series, t) : null;
  const arenaPanel = createArenaPanel(doc, state, t);
  if (arenaPanel) info.push(arenaPanel);
  if (state.movesLeft) info.push(createMovesLeft(doc, state.movesLeft, t));
  let timer: Timer | null = null;
  if (state.phase === 'playing' && state.turnEndsInMs !== null) {
    timer = createTimer(
      doc,
      (seconds) => t('tictaccrazy.game.timeLeft', { seconds }),
      urgentAt(state.turnSeconds, FAST_URGENT_SECONDS),
      state.turnSeconds ?? TURN_MS / 1000,
    );
    banner.append(timer.node);
  } else if (state.phase === 'finished' && state.turnEndsInMs !== null) {
    // Between two matches of a series: the next one starts by itself when this countdown ends.
    timer = createTimer(
      doc,
      (seconds) => t('tictaccrazy.game.nextIn', { seconds }),
      -1,
      NEXT_MATCH_MS / 1000,
    );
    timer.node.classList.add('vm-timer-text');
    banner.append(timer.node);
  }
  // The partner of the player of the turn (a person on the same team) may point at a move.
  const mover = state.turn === null ? undefined : state.players[state.turn];
  const canHint =
    state.phase === 'playing' &&
    !myTurn &&
    me?.side != null &&
    !me.bot &&
    mover !== undefined &&
    !mover.bot &&
    mover.side === me.side;
  if (canHint) {
    const tip = el(doc, 'p', 'vm-muted vm-hint-tip');
    tip.append(icon(doc, 'lightbulb'), t('tictaccrazy.game.hintTip'));
    info.push(tip);
  }
  if (state.powers) {
    const held = me?.side ? state.powers[me.side] : undefined;
    info.push(
      createPowersPanel(doc, {
        state,
        mySide: me?.side ?? null,
        usable: myTurn && held !== undefined && !held.used,
        pick: myTurn && held && !held.used ? options.powerPick : null,
        t,
        onStart: options.actions.startPower,
        onCancel: options.actions.cancelPower,
      }),
    );
  }
  const aiming = myTurn ? options.powerPick : null;
  const board: BoardLike =
    state.game === 'ghost'
      ? createGhostBoard(doc, {
          state,
          canMove: myTurn,
          mySide: me?.side ?? null,
          animate: options.animate,
          selection: typeof options.selection === 'number' ? options.selection : null,
          preview: options.preview.enabled,
          t,
          onPlace: options.actions.place,
          canHint,
          hint: options.hint,
          onHint: options.actions.sendHint,
        })
      : createBoard(doc, {
          state,
          canMove: myTurn,
          mySide: me?.side ?? null,
          animate: options.animate,
          selection: typeof options.selection === 'object' ? options.selection : null,
          preview: options.preview.enabled,
          t,
          onPush: options.actions.push,
          pick: aiming
            ? {
                mode: aiming.power === 'double' ? 'entry' : 'cell',
                pickableCells: pickableCells(state, me?.side ?? null, aiming),
                chosenCells: aiming.cells,
                chosenEntries: aiming.entries,
                onPick: options.actions.pickPowerTarget,
              }
            : null,
          canHint,
          hint: options.hint,
          onHint: options.actions.sendHint,
        });
  board.node.classList.toggle('vm-board-coords', options.coordinates.enabled);
  const foot: HTMLElement[] = [];
  let endControls: HTMLElement | null = null;
  if (options.isPlayer) {
    foot.push(
      createToggle(doc, {
        label: t('tictaccrazy.game.preview'),
        icon: 'eye',
        short: t('tictaccrazy.game.previewShort'),
        checked: options.preview.enabled,
        onChange: options.preview.onChange,
      }).node,
      createToggle(doc, {
        label: t('tictaccrazy.game.coordinates'),
        icon: 'hash',
        short: t('tictaccrazy.game.coordinatesShort'),
        checked: options.coordinates.enabled,
        onChange: options.coordinates.onChange,
      }).node,
      createToggle(doc, {
        label: t('tictaccrazy.game.sound'),
        icon: 'volume',
        short: t('tictaccrazy.game.soundShort'),
        checked: options.sound.enabled,
        onChange: options.sound.onChange,
      }).node,
    );
  }
  if (options.isHost) {
    const controls = el(doc, 'div', 'vm-host-controls');
    const withIcon = (node: HTMLButtonElement, name: Parameters<typeof icon>[1]) => {
      node.prepend(icon(doc, name));
      return node;
    };
    if (finished && (state.arena || (state.series && !state.series.over))) {
      controls.append(
        withIcon(
          button(doc, {
            label: t('tictaccrazy.host.nextMatch'),
            variant: 'go',
            onClick: options.actions.nextMatch,
          }),
          'push',
        ),
      );
    }
    controls.append(
      withIcon(
        button(doc, {
          label: t('tictaccrazy.host.restart'),
          variant: finished ? 'go' : undefined,
          onClick: () => {
            options.actions.confirmHostAction('restart');
          },
        }),
        'restart',
      ),
      withIcon(
        button(doc, {
          label: t('tictaccrazy.host.backToLobby'),
          onClick: () => {
            options.actions.confirmHostAction('backToLobby');
          },
        }),
        'exit',
      ),
    );
    if (finished) {
      // The result calls for the host's choice at once: big buttons, not a menu.
      controls.classList.add('vm-host-end');
      endControls = controls;
    } else {
      const menu = el(doc, 'details', 'vm-host-menu');
      menu.open = options.hostMenu.open;
      const setOpen = (open: boolean) => {
        menu.open = open;
        options.hostMenu.onToggle(open);
      };
      // The browser reports a change a moment later; a menu redrawn in between is gone and must not speak for the new one.
      menu.addEventListener('toggle', () => {
        if (menu.isConnected) options.hostMenu.onToggle(menu.open);
      });
      menu.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') setOpen(false);
      });
      // Choosing an item closes the menu; the confirmation takes over.
      controls.addEventListener('click', (event) => {
        if (event.target instanceof Element && event.target.closest('button')) setOpen(false);
      });
      const summary = el(doc, 'summary');
      summary.append(icon(doc, 'menu'), t('tictaccrazy.host.menu'));
      menu.append(summary, controls);
      foot.push(menu);
    }
  }
  // Groups so a wide screen can put the banner on top and the board between the two team panels (see `MATCH_CSS`).
  const group = (name: string, children: HTMLElement[]) => {
    const node = el(doc, 'div', `vm-match-${name}`);
    node.append(...children);
    return node;
  };
  const head = group('head', [banner]);
  if (score && state.series) {
    // The score with where the series stands: "Best of 3 · Match 2".
    const row = el(doc, 'div', 'vm-series-row');
    row.append(
      score,
      el(
        doc,
        'p',
        'vm-series-label',
        t('tictaccrazy.game.seriesLabel', {
          mode: t(`tictaccrazy.lobby.mode.${state.mode}`),
          n: Math.min(state.series.played + 1, SERIES_MAX_MATCHES),
        }),
      ),
    );
    head.append(row);
  }
  head.append(group('extra', info));
  const wrapper = el(doc, 'div', 'vm-match');
  const footGroup = group('foot', foot);
  if (me?.side) {
    // On a phone the top line says who I am: "Ana · Team X".
    footGroup.prepend(
      el(doc, 'p', 'vm-me-line', `${me.nickname} · ${t(`tictaccrazy.lobby.side${me.side}`)}`),
    );
  }
  wrapper.append(
    head,
    teamPanel(doc, 'X', options),
    group('board', [board.node]),
    teamPanel(doc, 'O', options),
    footGroup,
  );
  // The host's choice after the result sits apart from the toolbar, which stays at the top.
  if (endControls) wrapper.append(group('end', [endControls]));
  const nodes: HTMLElement[] = [wrapper];
  if (won) nodes.push(confetti(doc));
  return { nodes, board, timer };
}
