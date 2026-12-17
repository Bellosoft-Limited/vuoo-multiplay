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
  DEFAULT_MOVE_LIMIT,
  DEFAULT_FAST_TURN_SECONDS,
  FAST_TURN_SECONDS,
  MOVE_LIMIT_STEP,
  moveLimitRange,
} from '../../rules/match.js';
import { BOT_LEVELS } from '../../rules/bot.js';
import { GAME_KINDS } from '../../rules/ghost.js';
import { createStepper } from '../components/stepper.js';
import { icon, teamMark, type IconName } from '../components/icons.js';
import type { Actions, PresetChanges, Translate } from '../types.js';

const TEAMS: readonly Team[] = ['X', 'O'];
/** Most players of a side: one against one or two against two. */
const MAX_PER_SIDE = 2;

export const LOBBY_CSS = `
.vm-lobby { display: flex; flex-direction: column; align-items: center; gap: 1.25rem; width: min(100%, 76rem);
  margin-block: auto; }
.vm-lobby-head { display: flex; align-items: center; justify-content: space-between; gap: 1rem; width: 100%; }
.vm-lobby-head .vm-headline { text-align: left; font-size: 1.75rem; font-weight: 900; }
.vm-lobby-title { display: flex; align-items: center; gap: .75rem; }
.vm-lobby-logo { display: grid; grid-template-columns: 1fr 1fr; gap: .125rem; width: 2.75rem; height: 2.75rem; padding: .25rem; border-radius: .75rem;
  background: var(--vm-surface); }
.vm-lobby-logo .vm-team-mark { width: 100%; height: 100%; stroke-width: 5; }
.vm-lobby-logo .vm-team-mark-X { stroke: var(--vm-stripe-x); }
.vm-lobby-logo .vm-team-mark-O { stroke: var(--vm-stripe-o); }
.vm-lobby-pick { display: none; margin: 0; font-size: 1.5rem; font-weight: 900; text-align: center; }
.vm-lobby-panels { display: grid; gap: 1.25rem; width: 100%; }
@media (min-width: 52rem) {
  .vm-lobby-panels { grid-template-columns: minmax(0, 5fr) minmax(0, 7fr); grid-template-rows: auto 1fr; align-items: start;
    grid-template-areas: "teams settings" "footer settings"; }
  .vm-lobby-area-teams { grid-area: teams; }
  .vm-lobby-area-settings { grid-area: settings; }
  .vm-lobby-panels > .vm-lobby-footer { grid-area: footer; }
}
.vm-sides { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: .75rem; }
.vm-side { display: grid; gap: .75rem; align-content: start; justify-items: stretch; text-align: left;
  padding: 0 0 .75rem; border-radius: 1rem; overflow: hidden; background: var(--vm-cell);
  box-shadow: inset 0 0 0 2px var(--vm-border); }
.vm-side > :not(.vm-side-head) { margin-inline: .75rem; }
.vm-side-head { display: flex; align-items: center; gap: .625rem; padding: .75rem; color: var(--vm-on-banner); }
.vm-side-X .vm-side-head { background: var(--vm-banner-x); }
.vm-side-O .vm-side-head { background: var(--vm-banner-o); }
.vm-side-head h3 { margin: 0; font-size: 1.25rem; font-weight: 900; flex: 1; }
.vm-side-head .vm-team-mark { width: 2.5rem; height: 2.5rem; padding: .375rem; border-radius: .625rem; background: #fff; }
.vm-side-count { font-weight: 800; font-size: .95rem; font-variant-numeric: tabular-nums; opacity: .9; }
.vm-players { margin: 0; padding: 0; list-style: none; display: grid; gap: .5rem; min-height: 5.5rem; align-content: start; }
.vm-players li { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; font-weight: 700; font-size: 1.05rem; }
.vm-players li::before { content: attr(data-initial); display: grid; place-items: center; width: 2rem; height: 2rem;
  border-radius: 50%; flex: none; font-size: .95rem; box-shadow: inset 0 0 0 2px currentColor; }
.vm-side-X .vm-players li::before { color: var(--vm-x); }
.vm-side-O .vm-players li::before { color: var(--vm-o); }
.vm-players li[data-bot]::before { content: '🤖'; font-size: .9rem; }
.vm-players .vm-icon { color: var(--vm-highlight); }
.vm-tag { padding: .0625rem .5rem; border-radius: 999px; background: var(--vm-press); color: var(--vm-text-muted);
  font-size: .7rem; font-weight: 800; letter-spacing: .04em; text-transform: uppercase; }
.vm-offline { opacity: .5; }
.vm-side-actions { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
.vm-side-actions > .vm-side-join { flex: 1 1 5.5rem; white-space: nowrap; }
.vm-side-actions > :not(.vm-side-join) { flex: 0 0 auto; }
.vm-side-actions .vm-icon-only { min-width: 3.5rem; }
.vm-side-actions .vm-btn { padding: .5rem; font-size: .8rem; }
/* The label stays in the DOM for screen readers; the button shows only its drawing. */
.vm-icon-only { display: inline-flex; align-items: center; justify-content: center; gap: .25rem; }
.vm-icon-only > span { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.vm-icon-only .vm-icon { width: 1.25rem; height: 1.25rem; }
.vm-bot-stepper { display: inline-flex; align-items: stretch; overflow: hidden; border-radius: .875rem; background: var(--vm-raised);
  box-shadow: inset 0 0 0 2px var(--vm-border), 0 .25rem 0 var(--vm-edge); }
.vm-bot-stepper .vm-btn { width: 2.5rem; min-width: 0; padding: .5rem 0; border-radius: 0; background: none; box-shadow: none; }
.vm-bot-stepper .vm-btn + .vm-btn { box-shadow: inset 2px 0 0 var(--vm-border); }
.vm-bot-stepper .vm-btn:disabled { background: none; opacity: .4; }
.vm-bot-stepper .vm-btn .vm-icon { width: 1.25rem; height: 1.25rem; }
.vm-side-join[data-short]::after { content: attr(data-short); }
.vm-side-join .vm-icon { width: 1.1rem; height: 1.1rem; margin-right: .375rem; }
.vm-side-join { display: inline-flex; align-items: center; justify-content: center; }
.vm-side-join > span { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.vm-side-join:not([data-short]) > span { position: static; width: auto; height: auto; clip-path: none; }
.vm-side-actions .vm-side-join { font-size: .95rem; padding: .5rem; }
.vm-side-actions > [hidden] { display: none; }
.vm-side-join { background: var(--vm-text); color: var(--vm-bg); border-color: var(--vm-text); }
.vm-side-join:disabled { opacity: .75; }
.vm-waiting { display: flex; align-items: center; gap: .625rem; margin: 0; padding: .75rem 1rem; border-radius: .875rem;
  background: var(--vm-highlight-soft); color: var(--vm-highlight); font-weight: 700; }
.vm-presets { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
.vm-presets .vm-btn { display: inline-flex; align-items: center; gap: .375rem; padding: .375rem 1rem; border-radius: 999px; }
.vm-presets .vm-btn .vm-icon { width: 1.1rem; height: 1.1rem; }
.vm-presets .vm-btn[aria-pressed='true'] { background: var(--vm-highlight-soft); border-color: var(--vm-highlight);
  color: var(--vm-highlight); }
.vm-preset-custom { display: inline-flex; align-items: center; padding: .375rem 1rem; border-radius: 999px; border: 2px dashed var(--vm-border);
  font-weight: 800; color: var(--vm-text-muted); opacity: .6; }
.vm-preset-custom[aria-current='true'] { opacity: 1; border-style: solid; border-color: var(--vm-highlight); color: var(--vm-highlight); }
.vm-setting-grid { display: grid; gap: 1rem; grid-template-columns: repeat(auto-fit, minmax(15rem, 1fr)); }
.vm-setting-box { display: grid; gap: .625rem; padding: 1rem; border-radius: 1rem; background: var(--vm-cell); align-content: start; }
.vm-setting-box .vm-choice-label { font-size: 1.05rem; }
.vm-how { margin: 0; padding: 0; list-style: none; display: grid; gap: .75rem; }
.vm-how li { display: flex; align-items: center; gap: .75rem; font-weight: 700; font-size: 1.1rem; }
.vm-how li small { margin-left: auto; color: var(--vm-text-muted); font-weight: 600; font-size: .85rem; text-align: right; }
.vm-how .vm-icon { color: var(--vm-highlight); width: 1.5rem; height: 1.5rem; }
.vm-lobby-footer { position: static; z-index: 2; display: flex; flex-direction: column; align-items: stretch;
  gap: .75rem; width: 100%; padding: 1rem 1rem 1rem 1.25rem;
  border-radius: 1.5rem; background: var(--vm-surface);
  box-shadow: 0 0 0 2px var(--vm-border), 0 -.75rem 1.5rem var(--vm-bg), 0 .5rem 1.5rem var(--vm-shadow); }
.vm-summary { display: flex; flex-wrap: wrap; gap: .5rem; margin: 0; flex: 0 1 auto; min-width: 0; }
.vm-lobby-cta .vm-btn-go { display: inline-flex; align-items: center; gap: .625rem; }
.vm-lobby-cta .vm-btn-go .vm-icon { width: 1.25rem; height: 1.25rem; fill: currentColor; }
.vm-chip { display: inline-flex; align-items: center; gap: .375rem; padding: .25rem .75rem; border-radius: 999px;
  background: var(--vm-cell); font-weight: 700; font-size: .875rem; color: var(--vm-text-muted); white-space: nowrap; }
.vm-chip .vm-icon { color: var(--vm-text); width: 1.1em; height: 1.1em; }
.vm-sep { display: none; }
.vm-lobby-cta { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .75rem 1rem; }
.vm-lobby-status { display: flex; align-items: center; gap: .375rem; margin: 0; padding: .375rem .875rem; border-radius: 999px;
  font-size: .95rem; font-weight: 800; color: var(--vm-success);
  background: color-mix(in srgb, var(--vm-success) 14%, transparent); }
.vm-lobby-status-blocked { color: var(--vm-highlight); background: var(--vm-highlight-soft); }
@media (min-width: 52rem) {
  /* Under the teams, and in view while the host scrolls the settings. */
  .vm-lobby-footer { position: sticky; top: 1rem; }
  .vm-lobby-cta { flex-direction: column; align-items: stretch; }
  .vm-lobby-cta .vm-btn-go { justify-content: center; }
}
@media (max-width: 51.99rem) {
  .vm-lobby-footer { position: sticky; bottom: .75rem; padding: .75rem; border-radius: 1.25rem; }
  .vm-summary { display: none; }
}
@media (max-width: 40rem) {
  .vm-lobby-pick { display: block; }
  .vm-lobby-footer-guest { position: static; padding: 0; background: none; box-shadow: none; }
  .vm-lobby-footer-guest .vm-lobby-status:not(.vm-lobby-status-blocked) { display: none; }
  .vm-lobby-head .vm-headline { font-size: 1.35rem; }
  .vm-side-X { background: var(--vm-banner-x); color: var(--vm-on-banner); box-shadow: 0 .375rem 0 var(--vm-banner-x-edge); }
  .vm-side-O { background: var(--vm-banner-o); color: var(--vm-on-banner); box-shadow: 0 .375rem 0 var(--vm-banner-o-edge); }
  /* The blue team, then the orange one: a block each, full width. */
  .vm-sides { grid-template-columns: minmax(0, 1fr); gap: 1rem; }
  .vm-side-head { flex-direction: row; align-items: center; padding: .75rem .75rem .25rem; gap: .75rem; text-align: left; }
  .vm-side-head .vm-team-mark { width: 2.75rem; height: 2.75rem; padding: .375rem; border-radius: .75rem; }
  .vm-side-head h3 { font-size: 1.35rem; white-space: nowrap; }
  .vm-side-count { display: block; margin-left: auto; font-size: 1rem; }
  .vm-players { min-height: 3rem; text-align: left; }
  .vm-players li { justify-content: flex-start; }
  .vm-players li::before { color: #fff !important; }
  .vm-players .vm-icon { color: var(--vm-gold); }
  .vm-tag { background: rgb(255 255 255 / .2); color: #fff; }
  .vm-lobby-cta { width: 100%; flex-direction: column; align-items: stretch; margin-left: 0; text-align: center; }
  .vm-lobby-cta .vm-lobby-status { justify-content: center; }
}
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
  const onSide = state.players.filter((player) => player.side === team);
  const head = el(doc, 'div', 'vm-side-head');
  head.append(
    teamMark(doc, team),
    el(doc, 'h3', '', t(`tictaccrazy.lobby.side${team}`)),
    el(doc, 'span', 'vm-side-count', `${String(onSide.length)}/${String(MAX_PER_SIDE)}`),
  );
  card.append(head);
  // The game host is the first person seated: a bot never is.
  // With the room admin in control no seat is the game host: no tag and no crown.
  const hostIndex =
    state.control === 'admin' ? -1 : state.players.findIndex((player) => !player.bot);
  const list = el(doc, 'ul', 'vm-players');
  state.players.forEach((player, index) => {
    if (player.side !== team) return;
    const item = el(doc, 'li', player.online ? '' : 'vm-offline');
    item.dataset.initial = player.bot
      ? ''
      : (player.nickname.trim().charAt(0) || '?').toUpperCase();
    if (player.bot) item.dataset.bot = '';
    // The pieces of the label, joined by single spaces, still read as one sentence: "Ana (you) (host)".
    const pieces: (string | HTMLElement)[] = [player.nickname];
    if (index === myIndex) pieces.push(el(doc, 'span', 'vm-tag', t('tictaccrazy.lobby.you')));
    if (index === hostIndex) pieces.push(el(doc, 'span', 'vm-tag', t('tictaccrazy.lobby.host')));
    if (player.bot) pieces.push(t('tictaccrazy.lobby.bot.label'));
    if (!player.online) pieces.push(t('tictaccrazy.lobby.offline'));
    pieces.forEach((piece, at) => {
      if (at > 0) item.append(' ');
      item.append(piece);
      // The crown has no text: it sits right after the name and leaves the sentence as it was.
      if (at === 0 && index === hostIndex) item.append(icon(doc, 'crown'));
    });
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
        layout: 'pills',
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
  const actions = el(doc, 'div', 'vm-side-actions');
  if (options.isPlayer) {
    const join = button(doc, {
      label: t('tictaccrazy.lobby.join'),
      disabled: state.players[myIndex]?.side === team,
      onClick: () => {
        options.actions.chooseSide(team);
      },
    });
    join.classList.add('vm-side-join');
    if (join.disabled) {
      // My own team: "✓ Your team", the label stays for screen readers.
      join.dataset.short = t('tictaccrazy.lobby.yourTeam');
      join.replaceChildren(icon(doc, 'check'), el(doc, 'span', '', t('tictaccrazy.lobby.join')));
    } else {
      join.replaceChildren(el(doc, 'span', '', t('tictaccrazy.lobby.join')));
    }
    actions.append(join);
  }
  if (options.isHost) {
    const botButton = (
      label: string,
      sign: 'plus' | 'minus',
      disabled: boolean,
      onClick: () => void,
    ) => {
      const node = button(doc, { label, disabled, onClick });
      node.classList.add('vm-icon-only');
      node.title = label;
      node.replaceChildren(icon(doc, 'robot'), icon(doc, sign), el(doc, 'span', '', label));
      return node;
    };
    // No bot yet: one "bot +" button. With a bot: a "- / +" stepper to remove or add more. Labels stay in the DOM.
    const hasBot = onSide.some((player) => player.bot);
    const addBot = botButton(
      t('tictaccrazy.lobby.bot.add'),
      'plus',
      onSide.length >= MAX_PER_SIDE,
      () => {
        options.actions.addBot(team);
      },
    );
    const removeBot = botButton(t('tictaccrazy.lobby.bot.remove'), 'minus', !hasBot, () => {
      options.actions.removeBot(team);
    });
    if (hasBot) {
      const stepper = el(doc, 'div', 'vm-bot-stepper');
      for (const node of [removeBot, addBot]) node.querySelector('.vm-icon')?.remove();
      stepper.append(removeBot, addBot);
      actions.append(stepper);
    } else {
      removeBot.hidden = true;
      actions.append(addBot, removeBot);
    }
  }
  if (actions.childElementCount > 0) card.append(actions);
  return card;
}

const MODES: readonly SeriesMode[] = ['single', 'bestOf3', 'arena'];
const PUSH_STYLES: readonly PushStyle[] = ['classic', 'sliding'];

const SIZE_ICONS = { 3: 'grid3', 4: 'grid4', 5: 'grid5' } as const;
const GAME_ICONS: Record<GameKind, IconName> = { push: 'push', ghost: 'ghost', powers: 'bolt' };
const MODE_ICONS: Record<SeriesMode, IconName> = {
  single: 'single',
  bestOf3: 'trophy',
  arena: 'users',
};

/** The quick modes: one tap sets the game, the format, the board and the time. Only existing commands are sent. */
interface Preset {
  id: 'lightning' | 'classic' | 'crowd';
  game: GameKind;
  mode: SeriesMode;
  size: 3 | 4 | 5;
  seconds: number | null;
  limit: number | null;
}
const PRESETS: readonly Preset[] = [
  { id: 'lightning', game: 'push', mode: 'single', size: 3, seconds: 5, limit: null },
  { id: 'classic', game: 'push', mode: 'bestOf3', size: 4, seconds: null, limit: null },
  { id: 'crowd', game: 'push', mode: 'arena', size: 4, seconds: 8, limit: null },
];

function activePreset(state: GamePublicState): Preset['id'] | null {
  const match = PRESETS.find(
    (preset) =>
      preset.game === state.game &&
      preset.mode === state.mode &&
      preset.size === state.size &&
      preset.seconds === state.turnSeconds &&
      preset.limit === state.moveLimit,
  );
  return match?.id ?? null;
}

/** What differs from the room now: the caller sends it one setting after another, the game first. */
function presetChanges(preset: Preset, state: GamePublicState): PresetChanges {
  return {
    ...(state.game !== preset.game ? { game: preset.game } : {}),
    ...(state.mode !== preset.mode ? { mode: preset.mode } : {}),
    ...(state.size !== preset.size ? { size: preset.size } : {}),
    ...(state.turnSeconds !== preset.seconds ? { seconds: preset.seconds } : {}),
    ...(state.moveLimit !== preset.limit ? { limit: preset.limit } : {}),
  };
}

const PRESET_ICONS: Record<Preset['id'], IconName> = {
  lightning: 'bolt',
  classic: 'grid',
  crowd: 'users',
};

function presetRow(doc: Document, options: LobbyOptions): HTMLElement {
  const { state, t } = options;
  const active = activePreset(state);
  const row = el(doc, 'div', 'vm-presets');
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', t('tictaccrazy.lobby.preset.label'));
  for (const preset of PRESETS) {
    const node = button(doc, {
      label: t(`tictaccrazy.lobby.preset.${preset.id}`),
      onClick: () => {
        options.actions.applyPreset(presetChanges(preset, state));
      },
    });
    node.setAttribute('aria-pressed', String(active === preset.id));
    node.prepend(icon(doc, PRESET_ICONS[preset.id]));
    row.append(node);
  }
  // Editing any setting by hand lands here: it names the state, it is not a button to press.
  const custom = el(doc, 'span', 'vm-preset-custom', t('tictaccrazy.lobby.preset.custom'));
  if (active === null) custom.setAttribute('aria-current', 'true');
  row.append(custom);
  return row;
}

/** Seconds of a normal turn, for the summary of the settings. */
const NORMAL_SECONDS = 20;

type TimeChoice = 'normal' | 'fast';

/** The time per move: normal or fast; when fast is on, the host also picks the seconds. */
function timeSetting(doc: Document, options: LobbyOptions): HTMLElement[] {
  const { state, t } = options;
  const seconds = state.turnSeconds;
  const group = createChoiceGroup<TimeChoice>(doc, {
    label: t('tictaccrazy.lobby.time.label'),
    options: [
      {
        value: 'normal',
        label: t('tictaccrazy.lobby.time.normal'),
        icon: 'timer',
        description: t('tictaccrazy.lobby.time.normal.description'),
      },
      {
        value: 'fast',
        label: t('tictaccrazy.lobby.time.fast'),
        icon: 'bolt',
        description: t('tictaccrazy.lobby.time.fast.description', { seconds: seconds ?? 0 }),
      },
    ],
    selected: seconds === null ? 'normal' : 'fast',
    editable: options.isHost,
    layout: 'tiles',
    onPick: (choice) => {
      options.actions.chooseTurnTime(choice === 'normal' ? null : DEFAULT_FAST_TURN_SECONDS);
    },
  });
  if (!options.isHost || seconds === null) return [group];
  const presets = createChoiceGroup<number>(doc, {
    label: t('tictaccrazy.lobby.time.seconds.label'),
    options: [...FAST_TURN_SECONDS]
      .sort((a, b) => b - a)
      .map((value) => ({
        value,
        label: t('tictaccrazy.lobby.time.seconds.option', { seconds: value }),
        icon: 'bolt',
        sub:
          value <= 3
            ? t('tictaccrazy.lobby.time.sub.insane')
            : t('tictaccrazy.lobby.time.sub.fast'),
      })),
    selected: seconds,
    editable: true,
    layout: 'tiles',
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
        icon: 'infinity',
        description: t('tictaccrazy.lobby.limit.none.description'),
      },
      {
        value: 'limit',
        label: options.isHost
          ? t('tictaccrazy.lobby.limit.on')
          : t('tictaccrazy.lobby.limit.value', { limit: limit ?? 0 }),
        icon: 'hash',
        description: t('tictaccrazy.lobby.limit.on.description', { limit: limit ?? 0 }),
      },
    ],
    selected: limit === null ? 'none' : 'limit',
    editable: options.isHost,
    layout: 'tiles',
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

const box = (doc: Document, children: HTMLElement[]): HTMLElement => {
  const node = el(doc, 'div', 'vm-setting-box');
  node.append(...children);
  return node;
};

/** The settings of the next match for the game host: quick modes, game cards, then the details in blocks. */
function hostSettings(doc: Document, options: LobbyOptions): HTMLElement[] {
  const { state, t } = options;
  const grid = el(doc, 'div', 'vm-setting-grid');
  grid.append(
    box(doc, [
      createChoiceGroup(doc, {
        label: t('tictaccrazy.lobby.mode.label'),
        options: MODES.filter((mode) => state.game !== 'powers' || mode !== 'arena').map(
          (mode) => ({
            value: mode,
            label: t(`tictaccrazy.lobby.mode.${mode}`),
            icon: MODE_ICONS[mode],
            description: t(`tictaccrazy.lobby.mode.${mode}.description`),
          }),
        ),
        selected: state.mode,
        editable: true,
        layout: 'tiles',
        onPick: options.actions.chooseMode,
      }),
    ]),
    box(doc, [
      createChoiceGroup(doc, {
        label: t('tictaccrazy.lobby.size.label'),
        options: BOARD_SIZES.map((size) => ({
          value: size,
          label: t('tictaccrazy.lobby.size.option', { size }),
          icon: SIZE_ICONS[size],
          description: t('tictaccrazy.lobby.size.description', { length: winLengthFor(size) }),
        })),
        selected: state.size,
        editable: true,
        layout: 'tiles',
        onPick: options.actions.chooseSize,
      }),
    ]),
    box(doc, timeSetting(doc, options)),
    box(doc, limitSetting(doc, options)),
  );
  const nodes: HTMLElement[] = [
    presetRow(doc, options),
    createChoiceGroup<GameKind>(doc, {
      label: t('tictaccrazy.lobby.game.label'),
      // The Arena has no Powers game.
      options: GAME_KINDS.filter((game) => state.mode !== 'arena' || game !== 'powers').map(
        (game) => ({
          value: game,
          label: t(`tictaccrazy.lobby.game.${game}`),
          icon: GAME_ICONS[game],
          summary: t(`tictaccrazy.lobby.game.${game}.summary`),
          description: t(`tictaccrazy.lobby.game.${game}.description`),
        }),
      ),
      selected: state.game,
      editable: true,
      layout: 'cards',
      onPick: options.actions.chooseGame,
    }),
    grid,
  ];
  // How marks enter only matters when pushing.
  if (state.game !== 'ghost') {
    nodes.push(
      box(doc, [
        createChoiceGroup(doc, {
          label: t('tictaccrazy.lobby.push.label'),
          options: PUSH_STYLES.map((style) => ({
            value: style,
            label: t(`tictaccrazy.lobby.push.${style}`),
            icon: style === 'classic' ? 'pushStep' : 'slide',
            description: t(`tictaccrazy.lobby.push.${style}.description`),
          })),
          selected: state.pushStyle,
          editable: true,
          layout: 'chips',
          onPick: options.actions.choosePushStyle,
        }),
      ]),
    );
  }
  return nodes;
}

/** "How it will be": what everyone else sees, in plain language, one line per setting. */
function howItWillBe(doc: Document, options: LobbyOptions): HTMLElement[] {
  const { state, t } = options;
  const rows: [IconName, string, string][] = [
    [GAME_ICONS[state.game], t(`tictaccrazy.lobby.game.${state.game}`), ''],
    [MODE_ICONS[state.mode], t(`tictaccrazy.lobby.mode.${state.mode}`), ''],
    [
      'grid',
      t('tictaccrazy.lobby.size.option', { size: state.size }),
      t('tictaccrazy.lobby.size.description', { length: winLengthFor(state.size) }),
    ],
    ...(state.game !== 'ghost'
      ? [['push', t(`tictaccrazy.lobby.push.${state.pushStyle}`), ''] as [IconName, string, string]]
      : []),
    [
      state.turnSeconds === null ? 'timer' : 'bolt',
      t('tictaccrazy.lobby.time.summary', { seconds: state.turnSeconds ?? NORMAL_SECONDS }),
      '',
    ],
    state.moveLimit === null
      ? ['infinity', t('tictaccrazy.lobby.limit.none'), '']
      : ['hash', t('tictaccrazy.lobby.limit.value', { limit: state.moveLimit }), ''],
  ];
  const list = el(doc, 'ul', 'vm-how');
  for (const [name, text, note] of rows) {
    const item = el(doc, 'li');
    item.append(icon(doc, name), text);
    if (note) item.append(el(doc, 'small', '', note));
    list.append(item);
  }
  return [list];
}

/** The line that says the room is ready: who may start depends on who controls the lobby. */
function readyKey({ state, isHost }: LobbyOptions): string {
  if (state.control === 'admin') return 'tictaccrazy.lobby.readyAdmin';
  return isHost ? 'tictaccrazy.lobby.readyShort' : 'tictaccrazy.lobby.ready';
}

/** The settings panel body: editable for the game host, a readable list for everyone else. */
function settings(doc: Document, options: LobbyOptions): HTMLElement[] {
  return options.isHost ? hostSettings(doc, options) : howItWillBe(doc, options);
}

/** The picks that shape the next match as chips (icon and text), so anyone can read them at a glance. */
function summary(doc: Document, options: LobbyOptions): HTMLElement {
  const { state, t } = options;
  const parts: [IconName, string][] = [
    [GAME_ICONS[state.game], t(`tictaccrazy.lobby.game.${state.game}`)],
    [MODE_ICONS[state.mode], t(`tictaccrazy.lobby.mode.${state.mode}`)],
    ['grid', t('tictaccrazy.lobby.size.option', { size: state.size })],
    ...(state.game !== 'ghost'
      ? [['push', t(`tictaccrazy.lobby.push.${state.pushStyle}`)] as [IconName, string]]
      : []),
    ...(state.turnSeconds === null
      ? []
      : [
          ['bolt', t('tictaccrazy.lobby.time.summary', { seconds: state.turnSeconds })] as [
            IconName,
            string,
          ],
        ]),
    ...(state.moveLimit === null
      ? []
      : [
          ['hash', t('tictaccrazy.lobby.limit.summary', { limit: state.moveLimit })] as [
            IconName,
            string,
          ],
        ]),
  ];
  const node = el(doc, 'p', 'vm-summary');
  node.setAttribute(
    'aria-label',
    `${t('tictaccrazy.lobby.summary')}: ${parts.map(([, text]) => text).join(', ')}`,
  );
  parts.forEach(([name, text], at) => {
    // The separator keeps the text reading as one line (" · "); the chips hide it.
    if (at > 0) node.append(el(doc, 'span', 'vm-sep', ' · '));
    const chip = el(doc, 'span', 'vm-chip');
    chip.append(icon(doc, name), text);
    node.append(chip);
  });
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
    const line = el(doc, 'p', 'vm-waiting');
    line.append(icon(doc, 'hourglass'), `${t('tictaccrazy.lobby.noSide')}: ${names}`);
    children.push(line);
  }
  const arenaPanel = createArenaPanel(doc, state, t);
  if (arenaPanel) children.push(arenaPanel);
  return createPanel(doc, t('tictaccrazy.lobby.panel.teams'), children);
}

/**
 * The lobby in one block that centres itself in the free height (`margin-block: auto` never cuts the top): the
 * teams and the settings side by side on a wide screen and stacked on a phone, then a footer that stays in view with
 * the picks, why the match cannot start yet and the start button.
 */
export function renderLobby(doc: Document, options: LobbyOptions): HTMLElement {
  const { state, t } = options;
  const block = el(doc, 'div', 'vm-lobby');
  const panels = el(doc, 'div', 'vm-lobby-panels');
  const teamsNode = teams(doc, options);
  teamsNode.classList.add('vm-lobby-area-teams');
  const settingsNode = createPanel(
    doc,
    options.isHost ? t('tictaccrazy.lobby.panel.settings') : t('tictaccrazy.lobby.howItWillBe'),
    settings(doc, options),
  );
  settingsNode.classList.add('vm-lobby-area-settings');
  panels.append(teamsNode, settingsNode);
  const head = el(doc, 'div', 'vm-lobby-head');
  const title = el(doc, 'div', 'vm-lobby-title');
  const logo = el(doc, 'span', 'vm-lobby-logo');
  logo.append(teamMark(doc, 'X'), teamMark(doc, 'O'), teamMark(doc, 'O'), teamMark(doc, 'X'));
  title.append(logo, el(doc, 'h1', 'vm-headline', t('tictaccrazy.lobby.title')));
  const inRoom = el(doc, 'span', 'vm-chip');
  inRoom.append(icon(doc, 'users'), t('tictaccrazy.lobby.inRoom', { count: state.players.length }));
  head.append(title, inRoom);
  block.append(head, el(doc, 'p', 'vm-lobby-pick', t('tictaccrazy.lobby.pick')), panels);
  const footer = el(doc, 'div', `vm-lobby-footer${options.isHost ? '' : ' vm-lobby-footer-guest'}`);
  footer.append(summary(doc, options));
  const cta = el(doc, 'div', 'vm-lobby-cta');
  const blocked = state.startRefusal !== null;
  const status = el(doc, 'p', `vm-lobby-status${blocked ? ' vm-lobby-status-blocked' : ''}`);
  status.append(
    icon(doc, blocked ? 'hourglass' : 'check'),
    state.startRefusal ? t(`tictaccrazy.lobby.${state.startRefusal}`) : t(readyKey(options)),
  );
  cta.append(status);
  if (options.isHost) {
    const start = button(doc, {
      label: t('tictaccrazy.lobby.start'),
      variant: 'go',
      disabled: blocked,
      onClick: options.actions.startMatch,
    });
    start.prepend(icon(doc, 'play'));
    cta.append(start);
  } else {
    cta.append(
      el(
        doc,
        'p',
        'vm-muted',
        t(
          state.control === 'admin'
            ? 'tictaccrazy.lobby.waitingAdmin'
            : 'tictaccrazy.lobby.waitingHost',
        ),
      ),
    );
  }
  footer.append(cta);
  panels.append(footer);
  if (state.notice) {
    block.append(el(doc, 'p', 'vm-notice', t(`tictaccrazy.lobby.notice.${state.notice}`)));
  }
  return block;
}
