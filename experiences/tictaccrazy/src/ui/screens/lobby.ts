// The lobby: the two sides with their players, who waits without a side, why the match cannot start yet and, for the
// game host, the start button.
import { createArenaPanel } from '../components/arena.js';
import type { GamePublicState, Team } from '../../contracts.js';
import { button } from '../components/button.js';
import { createChoiceGroup } from '../components/choice-group.js';
import { createPanel } from '../components/panel.js';
import { el } from '../dom.js';
import type { BotLevel, GameKind, PushStyle, SeriesMode } from '../../contracts.js';
import { winLengthFor } from '../../rules/board.js';
import {
  BOARD_SIZES,
  DEFAULT_FAST_TURN_SECONDS,
  DEFAULT_MOVE_LIMIT,
  FAST_TURN_SECONDS,
  MOVE_LIMIT_STEP,
  moveLimitRange,
} from '../../rules/match.js';
import { BOT_LEVELS } from '../../rules/bot.js';
import { GAME_KINDS } from '../../rules/ghost.js';
import { createStepper } from '../components/stepper.js';
import type { Actions, Translate } from '../types.js';

const TEAMS: readonly Team[] = ['X', 'O'];
/** Most players of a side: one against one or two against two. */
const MAX_PER_SIDE = 2;

export const LOBBY_CSS = `
.vm-lobby { display: flex; flex-direction: column; align-items: center; gap: 1.5rem; width: min(100%, 60rem);
  margin-block: auto; }
.vm-lobby-panels { display: grid; gap: 1.5rem; width: 100%; }
@media (min-width: 52rem) { .vm-lobby-panels { grid-template-columns: 1fr 1fr; align-items: start; } }
.vm-sides { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; }
.vm-side { display: grid; gap: 1rem; align-content: start; justify-items: center; text-align: center;
  padding: 1.25rem .75rem; border-radius: 1rem; border: 2px solid var(--vm-border); border-top-width: 5px;
  background: var(--vm-bg); }
.vm-side-X { border-top-color: var(--vm-stripe-x); }
.vm-side-O { border-top-color: var(--vm-stripe-o); }
.vm-side h3 { margin: 0; font-size: 1.15rem; }
.vm-players { margin: 0; padding: 0; list-style: none; display: grid; gap: .5rem; justify-items: center; }
.vm-offline { opacity: .5; }
.vm-summary { margin: 0; padding: .375rem 1.25rem; border-radius: 999px; background: var(--vm-raised);
  box-shadow: 0 0 0 2px var(--vm-border); font-weight: 600; }
.vm-lobby-status { margin: 0; font-size: 1.15rem; font-weight: 700; text-align: center; }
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
  card.append(el(doc, 'h3', '', t(`tictaccrazy.lobby.side${team}`)));
  // The game host is the first person seated: a bot never is.
  const hostIndex = state.players.findIndex((player) => !player.bot);
  const list = el(doc, 'ul', 'vm-players');
  state.players.forEach((player, index) => {
    if (player.side !== team) return;
    const label = [
      player.nickname,
      index === myIndex ? t('tictaccrazy.lobby.you') : '',
      index === hostIndex ? t('tictaccrazy.lobby.host') : '',
      player.bot ? t('tictaccrazy.lobby.bot.label') : '',
      player.online ? '' : t('tictaccrazy.lobby.offline'),
    ]
      .filter(Boolean)
      .join(' ');
    const item = el(doc, 'li', player.online ? '' : 'vm-offline', label);
    if (player.bot && player.level) {
      const level = player.level;
      const levelGroup = createChoiceGroup<BotLevel>(doc, {
        label: t('tictaccrazy.lobby.bot.level.label'),
        options: BOT_LEVELS.map((value) => ({
          value,
          label: t(`tictaccrazy.lobby.bot.level.${value}`),
        })),
        selected: level,
        editable: options.isHost,
        onPick: (value) => {
          options.actions.chooseBotLevel(index, value);
        },
      });
      levelGroup.classList.add('vm-bot-level');
      item.append(levelGroup);
    }
    list.append(item);
  });
  card.append(list);
  if (options.isPlayer) {
    card.append(
      button(doc, {
        label: t('tictaccrazy.lobby.join'),
        disabled: state.players[myIndex]?.side === team,
        onClick: () => {
          options.actions.chooseSide(team);
        },
      }),
    );
  }
  if (options.isHost) {
    const onSide = state.players.filter((player) => player.side === team);
    card.append(
      button(doc, {
        label: t('tictaccrazy.lobby.bot.add'),
        disabled: onSide.length >= MAX_PER_SIDE,
        onClick: () => {
          options.actions.addBot(team);
        },
      }),
      button(doc, {
        label: t('tictaccrazy.lobby.bot.remove'),
        disabled: !onSide.some((player) => player.bot),
        onClick: () => {
          options.actions.removeBot(team);
        },
      }),
    );
  }
  return card;
}

const MODES: readonly SeriesMode[] = ['single', 'bestOf3', 'arena'];
const PUSH_STYLES: readonly PushStyle[] = ['classic', 'sliding'];

type TimeChoice = 'normal' | 'fast';

/** The time per move: normal, or fast with the seconds the game host picks among the presets. */
function timeSetting(doc: Document, options: LobbyOptions): HTMLElement[] {
  const { state, t } = options;
  const seconds = state.turnSeconds;
  const group = createChoiceGroup<TimeChoice>(doc, {
    label: t('tictaccrazy.lobby.time.label'),
    options: [
      {
        value: 'normal',
        label: t('tictaccrazy.lobby.time.normal'),
        description: t('tictaccrazy.lobby.time.normal.description'),
      },
      {
        value: 'fast',
        label: options.isHost
          ? t('tictaccrazy.lobby.time.fast')
          : t('tictaccrazy.lobby.time.fastValue', { seconds: seconds ?? 0 }),
        description: t('tictaccrazy.lobby.time.fast.description', { seconds: seconds ?? 0 }),
      },
    ],
    selected: seconds === null ? 'normal' : 'fast',
    editable: options.isHost,
    onPick: (choice) => {
      options.actions.chooseTurnTime(choice === 'normal' ? null : DEFAULT_FAST_TURN_SECONDS);
    },
  });
  if (!options.isHost || seconds === null) return [group];
  const presets = createChoiceGroup<number>(doc, {
    label: t('tictaccrazy.lobby.time.seconds.label'),
    options: FAST_TURN_SECONDS.map((value) => ({
      value,
      label: t('tictaccrazy.lobby.time.seconds.option', { seconds: value }),
    })),
    selected: seconds,
    editable: true,
    onPick: options.actions.chooseTurnTime,
  });
  return [group, presets];
}

type LimitChoice = 'none' | 'limit';

/** The moves setting: no limit, or a limit the game host adjusts with the stepper. */
function limitSetting(doc: Document, options: LobbyOptions): HTMLElement[] {
  const { state, t } = options;
  const limit = state.moveLimit;
  const group = createChoiceGroup<LimitChoice>(doc, {
    label: t('tictaccrazy.lobby.limit.label'),
    options: [
      {
        value: 'none',
        label: t('tictaccrazy.lobby.limit.none'),
        description: t('tictaccrazy.lobby.limit.none.description'),
      },
      {
        value: 'limit',
        label: options.isHost
          ? t('tictaccrazy.lobby.limit.on')
          : t('tictaccrazy.lobby.limit.value', { limit: limit ?? 0 }),
        description: t('tictaccrazy.lobby.limit.on.description', { limit: limit ?? 0 }),
      },
    ],
    selected: limit === null ? 'none' : 'limit',
    editable: options.isHost,
    onPick: (choice) => {
      options.actions.chooseMoveLimit(choice === 'none' ? null : DEFAULT_MOVE_LIMIT);
    },
  });
  if (!options.isHost || limit === null) return [group];
  const stepper = createStepper(doc, {
    value: limit,
    ...moveLimitRange(state.game),
    step: MOVE_LIMIT_STEP,
    format: (value) => t('tictaccrazy.lobby.limit.value', { limit: value }),
    decreaseLabel: t('tictaccrazy.lobby.limit.decrease'),
    increaseLabel: t('tictaccrazy.lobby.limit.increase'),
    onChange: options.actions.chooseMoveLimit,
  });
  return [group, stepper];
}

/** The settings of the next match: the game host picks them, everyone else sees the picks. */
function settings(doc: Document, options: LobbyOptions): HTMLElement[] {
  const { state, t } = options;
  return [
    createChoiceGroup<GameKind>(doc, {
      label: t('tictaccrazy.lobby.game.label'),
      // The Arena has no Powers game.
      options: GAME_KINDS.filter((game) => state.mode !== 'arena' || game !== 'powers').map(
        (game) => ({
          value: game,
          label: t(`tictaccrazy.lobby.game.${game}`),
          description: t(`tictaccrazy.lobby.game.${game}.description`),
        }),
      ),
      selected: state.game,
      editable: options.isHost,
      onPick: options.actions.chooseGame,
    }),
    createChoiceGroup(doc, {
      label: t('tictaccrazy.lobby.mode.label'),
      options: MODES.filter((mode) => state.game !== 'powers' || mode !== 'arena').map((mode) => ({
        value: mode,
        label: t(`tictaccrazy.lobby.mode.${mode}`),
        description: t(`tictaccrazy.lobby.mode.${mode}.description`),
      })),
      selected: state.mode,
      editable: options.isHost,
      onPick: options.actions.chooseMode,
    }),
    createChoiceGroup(doc, {
      label: t('tictaccrazy.lobby.size.label'),
      options: BOARD_SIZES.map((size) => ({
        value: size,
        label: t('tictaccrazy.lobby.size.option', { size }),
        description: t('tictaccrazy.lobby.size.description', { length: winLengthFor(size) }),
      })),
      selected: state.size,
      editable: options.isHost,
      onPick: options.actions.chooseSize,
    }),
    // How marks enter only matters when pushing.
    ...(state.game !== 'ghost'
      ? [
          createChoiceGroup(doc, {
            label: t('tictaccrazy.lobby.push.label'),
            options: PUSH_STYLES.map((style) => ({
              value: style,
              label: t(`tictaccrazy.lobby.push.${style}`),
              description: t(`tictaccrazy.lobby.push.${style}.description`),
            })),
            selected: state.pushStyle,
            editable: options.isHost,
            onPick: options.actions.choosePushStyle,
          }),
        ]
      : []),
    ...timeSetting(doc, options),
    ...limitSetting(doc, options),
  ];
}

/** One line with the picks that shape the next match, so anyone can read them at a glance. */
function summary(doc: Document, options: LobbyOptions): HTMLElement {
  const { state, t } = options;
  const parts = [
    t(`tictaccrazy.lobby.game.${state.game}`),
    t(`tictaccrazy.lobby.mode.${state.mode}`),
    t('tictaccrazy.lobby.size.option', { size: state.size }),
    ...(state.game !== 'ghost' ? [t(`tictaccrazy.lobby.push.${state.pushStyle}`)] : []),
    ...(state.turnSeconds === null
      ? []
      : [t('tictaccrazy.lobby.time.summary', { seconds: state.turnSeconds })]),
    ...(state.moveLimit === null
      ? []
      : [t('tictaccrazy.lobby.limit.summary', { limit: state.moveLimit })]),
  ];
  const node = el(doc, 'p', 'vm-summary', parts.join(' · '));
  node.setAttribute('aria-label', `${t('tictaccrazy.lobby.summary')}: ${parts.join(', ')}`);
  return node;
}

/** The teams panel: both sides with their players and who still waits without one. */
function teams(doc: Document, options: LobbyOptions): HTMLElement {
  const { state, t } = options;
  const sides = el(doc, 'div', 'vm-sides');
  sides.append(...TEAMS.map((team) => sideCard(doc, team, options)));
  const children: HTMLElement[] = [sides];
  const waiting = state.players.filter((player) => player.side === null);
  if (waiting.length > 0) {
    const names = waiting.map((player) => player.nickname).join(', ');
    children.push(el(doc, 'p', 'vm-muted', `${t('tictaccrazy.lobby.noSide')}: ${names}`));
  }
  const arenaPanel = createArenaPanel(doc, state, t);
  if (arenaPanel) children.push(arenaPanel);
  return createPanel(doc, t('tictaccrazy.lobby.panel.teams'), children);
}

/**
 * The lobby in one block that centres itself in the free height (`margin-block: auto` never cuts the top): the
 * teams and the settings side by side on a wide screen and stacked on a phone, then the summary, why the match
 * cannot start yet and the start button.
 */
export function renderLobby(doc: Document, options: LobbyOptions): HTMLElement {
  const { state, t } = options;
  const block = el(doc, 'div', 'vm-lobby');
  const panels = el(doc, 'div', 'vm-lobby-panels');
  panels.append(
    teams(doc, options),
    createPanel(doc, t('tictaccrazy.lobby.panel.settings'), settings(doc, options)),
  );
  block.append(
    el(doc, 'h1', 'vm-headline', t('tictaccrazy.lobby.title')),
    panels,
    summary(doc, options),
  );
  block.append(
    el(
      doc,
      'p',
      'vm-lobby-status',
      state.startRefusal
        ? t(`tictaccrazy.lobby.${state.startRefusal}`)
        : t('tictaccrazy.lobby.ready'),
    ),
  );
  if (options.isHost) {
    block.append(
      button(doc, {
        label: t('tictaccrazy.lobby.start'),
        variant: 'primary',
        disabled: state.startRefusal !== null,
        onClick: options.actions.startMatch,
      }),
    );
  } else {
    block.append(el(doc, 'p', 'vm-muted', t('tictaccrazy.lobby.waitingHost')));
  }
  if (state.notice) {
    block.append(el(doc, 'p', 'vm-notice', t(`tictaccrazy.lobby.notice.${state.notice}`)));
  }
  return block;
}
