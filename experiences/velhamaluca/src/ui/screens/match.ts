// The match screen: headline, team, turn timer, board and, for the game host, restart and back to the lobby.
import type { GamePublicState } from '../../contracts.js';
import { button } from '../components/button.js';
import { createBoard, type Board } from '../components/board.js';
import { createScoreboard } from '../components/scoreboard.js';
import { createTimer, type Timer } from '../components/timer.js';
import type { Selection } from '../controller-model.js';
import { el } from '../dom.js';
import type { Actions, Translate } from '../types.js';

export const MATCH_CSS = `
.vm-host-controls { display: flex; flex-wrap: wrap; justify-content: center; gap: 1rem; }
`;

export interface MatchOptions {
  state: GamePublicState;
  myIndex: number;
  isPlayer: boolean;
  isHost: boolean;
  animate: boolean;
  selection: Selection | null;
  t: Translate;
  actions: Actions;
}

export interface Match {
  nodes: HTMLElement[];
  board: Board;
  /** Absent when the match has no running turn (finished). */
  timer: Timer | null;
}

function headline(options: MatchOptions): string {
  const { state, myIndex, t } = options;
  const me = state.players[myIndex];
  if (state.winner && state.series) {
    const key = state.series.champion ? 'seriesWin' : 'matchWin';
    return t(`velhamaluca.game.${key}`, { team: state.winner.team });
  }
  if (state.winner) return t('velhamaluca.game.win', { team: state.winner.team });
  if (options.isPlayer && me && me.side === null) return t('velhamaluca.game.watching');
  if (state.phase === 'playing' && myIndex >= 0 && state.turn === myIndex) {
    return t('velhamaluca.game.yourTurn');
  }
  const mover = state.turn === null ? undefined : state.players[state.turn];
  return t('velhamaluca.game.turnOf', { nickname: mover?.nickname ?? '' });
}

export function renderMatch(doc: Document, options: MatchOptions): Match {
  const { state, myIndex, t } = options;
  const me = state.players[myIndex];
  const myTurn = state.phase === 'playing' && myIndex >= 0 && state.turn === myIndex;
  const nodes: HTMLElement[] = [el(doc, 'p', 'vm-headline', headline(options))];
  if (me?.side) nodes.push(el(doc, 'p', 'vm-muted', t('velhamaluca.game.team', { team: me.side })));
  if (state.series) nodes.push(createScoreboard(doc, state.series, t));
  let timer: Timer | null = null;
  if (state.phase === 'playing' && state.turnEndsInMs !== null) {
    timer = createTimer(doc, (seconds) => t('velhamaluca.game.timeLeft', { seconds }));
    nodes.push(timer.node);
  } else if (state.phase === 'finished' && state.turnEndsInMs !== null) {
    // Between two matches of a series: the next one starts by itself when this countdown ends.
    timer = createTimer(doc, (seconds) => t('velhamaluca.game.nextIn', { seconds }), -1);
    nodes.push(timer.node);
  }
  const board = createBoard(doc, {
    state,
    canMove: myTurn,
    mySide: me?.side ?? null,
    animate: options.animate,
    selection: options.selection,
    t,
    onPush: options.actions.push,
  });
  nodes.push(board.node);
  if (options.isHost) {
    const controls = el(doc, 'div', 'vm-host-controls');
    if (state.phase === 'finished' && state.series && !state.series.champion) {
      controls.append(
        button(doc, {
          label: t('velhamaluca.host.nextMatch'),
          variant: 'primary',
          onClick: options.actions.nextMatch,
        }),
      );
    }
    controls.append(
      button(doc, {
        label: t('velhamaluca.host.restart'),
        onClick: () => {
          options.actions.confirmHostAction('restart');
        },
      }),
      button(doc, {
        label: t('velhamaluca.host.backToLobby'),
        onClick: () => {
          options.actions.confirmHostAction('backToLobby');
        },
      }),
    );
    nodes.push(controls);
  }
  return { nodes, board, timer };
}
