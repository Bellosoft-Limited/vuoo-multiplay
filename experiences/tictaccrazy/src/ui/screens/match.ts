// The match screen: headline, team, turn timer, board and, for the game host, restart and back to the lobby.
import type { GamePublicState, Hint } from '../../contracts.js';
import { button } from '../components/button.js';
import { createBoard } from '../components/board.js';
import { createGhostBoard } from '../components/ghost-board.js';
import { createMovesLeft } from '../components/moves-left.js';
import { createArenaPanel } from '../components/arena.js';
import { createScoreboard } from '../components/scoreboard.js';
import { createToggle } from '../components/toggle.js';
import { createTimer, urgentAt, type Timer } from '../components/timer.js';
import type { Selection } from '../controller-model.js';
import { el } from '../dom.js';
import { winLengthFor } from '../../rules/board.js';
import { marksPerTeam } from '../../rules/ghost.js';
import { FAST_URGENT_SECONDS } from '../../rules/match.js';
import { createPowersPanel } from '../components/powers.js';
import type { Actions, PowerPick, Translate } from '../types.js';

export const MATCH_CSS = `
.vm-win-length { margin: 0; color: var(--vm-text-muted); font-size: .95rem; }
.vm-host-controls { display: flex; flex-wrap: wrap; justify-content: center; gap: 1rem; }
.vm-match { display: grid; justify-items: center; gap: 2rem; width: min(100%, 36rem); }
.vm-match-head, .vm-match-foot { display: flex; flex-direction: column; align-items: center; gap: 1.5rem;
  min-width: 0; max-width: 100%; }
.vm-match-board { display: grid; justify-items: center; width: 100%; }
/* A wide screen puts the board on the left, as large as the height allows, and the information and controls beside it. */
@media (min-width: 62rem) {
  .vm-match { width: min(100%, 80rem); grid-template-columns: minmax(0, 1fr) minmax(19rem, 28rem);
    grid-template-areas: "board head" "board foot"; column-gap: 4rem; row-gap: 1.5rem; align-items: start; }
  .vm-match-head { grid-area: head; align-self: end; }
  .vm-match-foot { grid-area: foot; align-self: start; }
  .vm-match-board { grid-area: board; align-self: center; }
  .vm-match-board .vm-board { width: min(100%, 46rem, 78vh); }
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
  /** The player's own sound preference, and what to do when they change it. */
  sound: { enabled: boolean; onChange: (enabled: boolean) => void };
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

export function renderMatch(doc: Document, options: MatchOptions): Match {
  const { state, myIndex, t } = options;
  const me = state.players[myIndex];
  const myTurn = state.phase === 'playing' && myIndex >= 0 && state.turn === myIndex;
  const nodes: HTMLElement[] = [el(doc, 'p', 'vm-headline', headline(options))];
  if (me?.side) nodes.push(el(doc, 'p', 'vm-muted', t('tictaccrazy.game.team', { team: me.side })));
  nodes.push(
    el(
      doc,
      'p',
      'vm-win-length',
      t('tictaccrazy.game.winLength', { length: winLengthFor(state.size) }),
    ),
  );
  if (state.game === 'ghost') {
    nodes.push(
      el(
        doc,
        'p',
        'vm-win-length',
        t('tictaccrazy.game.keeps', { count: marksPerTeam(state.size) }),
      ),
    );
  }
  if (state.series) nodes.push(createScoreboard(doc, state.series, t));
  const arenaPanel = createArenaPanel(doc, state, t);
  if (arenaPanel) nodes.push(arenaPanel);
  if (state.movesLeft) nodes.push(createMovesLeft(doc, state.movesLeft, t));
  let timer: Timer | null = null;
  if (state.phase === 'playing' && state.turnEndsInMs !== null) {
    timer = createTimer(
      doc,
      (seconds) => t('tictaccrazy.game.timeLeft', { seconds }),
      urgentAt(state.turnSeconds, FAST_URGENT_SECONDS),
    );
    nodes.push(timer.node);
  } else if (state.phase === 'finished' && state.turnEndsInMs !== null) {
    // Between two matches of a series: the next one starts by itself when this countdown ends.
    timer = createTimer(doc, (seconds) => t('tictaccrazy.game.nextIn', { seconds }), -1);
    nodes.push(timer.node);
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
  if (canHint) nodes.push(el(doc, 'p', 'vm-muted', t('tictaccrazy.game.hintTip')));
  if (state.powers) {
    const held = me?.side ? state.powers[me.side] : undefined;
    nodes.push(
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
  const foot: HTMLElement[] = [];
  if (options.isPlayer) {
    foot.push(
      createToggle(doc, {
        label: t('tictaccrazy.game.preview'),
        checked: options.preview.enabled,
        onChange: options.preview.onChange,
      }).node,
      createToggle(doc, {
        label: t('tictaccrazy.game.sound'),
        checked: options.sound.enabled,
        onChange: options.sound.onChange,
      }).node,
    );
  }
  if (options.isHost) {
    const controls = el(doc, 'div', 'vm-host-controls');
    if (state.phase === 'finished' && (state.arena || (state.series && !state.series.over))) {
      controls.append(
        button(doc, {
          label: t('tictaccrazy.host.nextMatch'),
          variant: 'primary',
          onClick: options.actions.nextMatch,
        }),
      );
    }
    controls.append(
      button(doc, {
        label: t('tictaccrazy.host.restart'),
        onClick: () => {
          options.actions.confirmHostAction('restart');
        },
      }),
      button(doc, {
        label: t('tictaccrazy.host.backToLobby'),
        onClick: () => {
          options.actions.confirmHostAction('backToLobby');
        },
      }),
    );
    foot.push(controls);
  }
  // Three groups so a wide screen can put the board beside the information and the controls (see `MATCH_CSS`).
  const group = (name: string, children: HTMLElement[]) => {
    const node = el(doc, 'div', `vm-match-${name}`);
    node.append(...children);
    return node;
  };
  const wrapper = el(doc, 'div', 'vm-match');
  wrapper.append(group('head', nodes), group('board', [board.node]), group('foot', foot));
  return { nodes: [wrapper], board, timer };
}
