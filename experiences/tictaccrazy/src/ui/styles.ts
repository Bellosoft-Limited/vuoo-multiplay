// The stylesheet of the player screen: the theme tokens first, then each component's and screen's own CSS.
import { BOARD_CSS } from './components/board.js';
import { GHOST_BOARD_CSS } from './components/ghost-board.js';
import { BUTTON_CSS } from './components/button.js';
import { ICON_CSS } from './components/icons.js';
import { ARENA_CSS } from './components/arena.js';
import { SCOREBOARD_CSS } from './components/scoreboard.js';
import { CHOICE_GROUP_CSS } from './components/choice-group.js';
import { MOVES_LEFT_CSS } from './components/moves-left.js';
import { STEPPER_CSS } from './components/stepper.js';
import { TOGGLE_CSS } from './components/toggle.js';
import { PANEL_CSS } from './components/panel.js';
import { CONFIRM_DIALOG_CSS } from './components/confirm-dialog.js';
import { POWERS_CSS } from './components/powers.js';
import { REACTIONS_CSS } from './components/reactions.js';
import { TIMER_CSS } from './components/timer.js';
import { LOBBY_CSS } from './screens/lobby.js';
import { MATCH_CSS } from './screens/match.js';
import { BASE_CSS } from './theme/base.js';
import { PALETTE_CSS } from './theme/palette.js';

export const CSS = [
  PALETTE_CSS,
  BASE_CSS,
  ICON_CSS,
  BUTTON_CSS,
  CHOICE_GROUP_CSS,
  PANEL_CSS,
  CONFIRM_DIALOG_CSS,
  TIMER_CSS,
  SCOREBOARD_CSS,
  ARENA_CSS,
  TOGGLE_CSS,
  REACTIONS_CSS,
  POWERS_CSS,
  STEPPER_CSS,
  MOVES_LEFT_CSS,
  BOARD_CSS,
  GHOST_BOARD_CSS,
  LOBBY_CSS,
  MATCH_CSS,
].join('');
