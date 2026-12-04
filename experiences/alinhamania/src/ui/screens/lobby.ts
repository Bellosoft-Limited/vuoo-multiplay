// The lobby: the two sides with their players, who waits without a side, why the match cannot start yet and, for the
// game host, the start button.
import type { GamePublicState, Team } from '../../contracts.js';
import { button } from '../components/button.js';
import { el } from '../dom.js';
import type { SeriesMode } from '../../contracts.js';
import type { Actions, Translate } from '../types.js';

const TEAMS: readonly Team[] = ['X', 'O'];

export const LOBBY_CSS = `
.vm-lobby { display: flex; flex-direction: column; align-items: center; gap: 2rem; width: 100%;
  margin-block: auto; }
.vm-sides { display: grid; grid-template-columns: 1fr 1fr; gap: 1.5rem; width: min(100%, 32rem); }
.vm-side { display: grid; gap: 1rem; align-content: start; justify-items: center; text-align: center;
  padding: 1.5rem 1rem; border-radius: 1rem; border: 3px solid var(--vm-border); background: var(--vm-surface); }
.vm-side-X { border-top-color: var(--vm-stripe-x); }
.vm-side-O { border-top-color: var(--vm-stripe-o); }
.vm-side h2 { margin: 0; font-size: 1.25rem; }
.vm-players { margin: 0; padding: 0; list-style: none; display: grid; gap: .5rem; justify-items: center; }
.vm-offline { opacity: .5; }
.vm-mode { display: grid; gap: .5rem; justify-items: center; }
.vm-mode-options { display: flex; gap: .5rem; }
.vm-btn[aria-pressed='true'] { background: var(--vm-primary); color: var(--vm-on-primary);
  border-color: var(--vm-primary); }
`;

export interface LobbyOptions {
  state: GamePublicState;
  /** Index of this player among the seats, or -1 when it has no seat. */
  myIndex: number;
  isPlayer: boolean;
  isHost: boolean;
  t: Translate;
  actions: Actions;
}

function sideCard(doc: Document, team: Team, options: LobbyOptions): HTMLElement {
  const { state, myIndex, t } = options;
  const card = el(doc, 'section', `vm-side vm-side-${team}`);
  card.append(el(doc, 'h2', '', t(`alinhamania.lobby.side${team}`)));
  const list = el(doc, 'ul', 'vm-players');
  state.players.forEach((player, index) => {
    if (player.side !== team) return;
    const label = [
      player.nickname,
      index === myIndex ? t('alinhamania.lobby.you') : '',
      index === 0 ? t('alinhamania.lobby.host') : '',
      player.online ? '' : t('alinhamania.lobby.offline'),
    ]
      .filter(Boolean)
      .join(' ');
    list.append(el(doc, 'li', player.online ? '' : 'vm-offline', label));
  });
  card.append(list);
  if (options.isPlayer) {
    card.append(
      button(doc, {
        label: t('alinhamania.lobby.join'),
        disabled: state.players[myIndex]?.side === team,
        onClick: () => {
          options.actions.chooseSide(team);
        },
      }),
    );
  }
  return card;
}

const MODES: readonly SeriesMode[] = ['single', 'bestOf3'];

/** The game type: the game host picks it, everyone else sees the pick. */
function modePicker(doc: Document, options: LobbyOptions): HTMLElement {
  const { state, t } = options;
  const block = el(doc, 'div', 'vm-mode');
  block.append(el(doc, 'p', 'vm-muted', t('alinhamania.lobby.mode.label')));
  if (!options.isHost) {
    block.append(el(doc, 'p', '', t(`alinhamania.lobby.mode.${state.mode}`)));
    return block;
  }
  const choices = el(doc, 'div', 'vm-mode-options');
  choices.setAttribute('role', 'group');
  choices.append(
    ...MODES.map((mode) => {
      const choice = button(doc, {
        label: t(`alinhamania.lobby.mode.${mode}`),
        onClick: () => {
          options.actions.chooseMode(mode);
        },
      });
      choice.setAttribute('aria-pressed', String(state.mode === mode));
      return choice;
    }),
  );
  block.append(choices);
  return block;
}

/** The lobby in one block that centres itself in the free height; `margin-block: auto` never cuts the top. */
export function renderLobby(doc: Document, options: LobbyOptions): HTMLElement {
  const { state, t } = options;
  const block = el(doc, 'div', 'vm-lobby');
  const sides = el(doc, 'div', 'vm-sides');
  sides.append(...TEAMS.map((team) => sideCard(doc, team, options)));
  block.append(el(doc, 'h1', 'vm-headline', t('alinhamania.lobby.title')), sides);
  const waiting = state.players.filter((player) => player.side === null);
  if (waiting.length > 0) {
    const names = waiting.map((player) => player.nickname).join(', ');
    block.append(el(doc, 'p', 'vm-muted', `${t('alinhamania.lobby.noSide')}: ${names}`));
  }
  block.append(modePicker(doc, options));
  block.append(
    el(
      doc,
      'p',
      'vm-headline',
      state.startRefusal
        ? t(`alinhamania.lobby.${state.startRefusal}`)
        : t('alinhamania.lobby.ready'),
    ),
  );
  if (options.isHost) {
    block.append(
      button(doc, {
        label: t('alinhamania.lobby.start'),
        disabled: state.startRefusal !== null,
        onClick: options.actions.startMatch,
      }),
    );
  }
  if (state.notice) {
    block.append(el(doc, 'p', 'vm-notice', t(`alinhamania.lobby.notice.${state.notice}`)));
  }
  return block;
}
