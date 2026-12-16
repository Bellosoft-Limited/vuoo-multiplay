// The player screen (ADR-0008): player mode when the connection has a seat, host mode when it has host rights,
// both when the owner also plays. Every rule stays on the server: the screen only sends intentions (pick a side,
// push through an edge) and renders what it receives. This file only wires the pieces: state, commands, the
// countdown anchor and the keyboard. The pieces live in `components/` (button, timer, board, confirm dialog),
// `screens/` (lobby, match) and `theme/` (palette, base styles); each owns its own CSS.
import type { ExperienceUiContext } from '@vuoo/experience-sdk/client';

import {
  GAME_COMMANDS,
  type Edge,
  type GamePrivateState,
  type GamePublicState,
} from '../contracts.js';
import { confirmDialog } from './components/confirm-dialog.js';
import type { BoardLike } from './screens/match.js';
import { FAST_URGENT_SECONDS } from '../rules/match.js';
import { urgentAt, type Timer } from './components/timer.js';
import { el } from './dom.js';
import { countdownEffect, effectsFor } from './controller-model.js';
import { coordinatesPreference, previewPreference, soundPreference } from './preferences.js';
import { createSound } from './sound.js';
import { createReactionBar, createReactionFeed } from './components/reactions.js';
import { renderLobby } from './screens/lobby.js';
import { renderMatch } from './screens/match.js';
import { CSS } from './styles.js';
import type { Actions, PowerPick } from './types.js';

type Context = ExperienceUiContext<GamePublicState, GamePrivateState>;

export function mountGameController(element: HTMLElement, context: Context): () => void {
  const doc = element.ownerDocument;
  const { t, viewer } = context;
  const isPlayer = viewer.participantId !== null;

  const unmounted = new AbortController();
  const style = el(doc, 'style');
  style.textContent = CSS;
  const root = el(doc, 'div', 'vm-root');
  root.dataset.testid = 'tictaccrazy-controller';
  // Reactions of other players: one feed for the whole life of the screen, so a chip outlives the next render.
  const reactionFeed = createReactionFeed(doc);
  element.append(style, root, reactionFeed.node);

  // The power this player is aiming and the targets picked so far: screen-only, the server hears one command.
  let powerPick: PowerPick | null = null;

  const actions: Actions = {
    startPower: (power) => {
      powerPick = { power, cells: [], entries: [] };
      render();
    },
    cancelPower: () => {
      powerPick = null;
      render();
    },
    pickPowerTarget: (target) => {
      const state = context.getSnapshot().publicState;
      const pick = powerPick;
      if (!state || !pick) return;
      if ('cell' in target) {
        const mark = state.board[target.cell];
        const mySide = state.players[context.getSnapshot().privateState?.index ?? -1]?.side;
        if (pick.power === 'remove') {
          if (!mark || mark === mySide) return;
          powerPick = null;
          void context.sendCommand(GAME_COMMANDS.usePower, { power: 'remove', cell: target.cell });
        } else if (pick.power === 'swap') {
          const [first] = pick.cells;
          if (first === undefined) {
            powerPick = { ...pick, cells: [target.cell] };
          } else if (first !== target.cell && state.board[first] !== mark) {
            powerPick = null;
            void context.sendCommand(GAME_COMMANDS.usePower, {
              power: 'swap',
              cells: [first, target.cell],
            });
          } else return;
        }
      } else if (pick.power === 'double') {
        const [first] = pick.entries;
        if (!first) {
          powerPick = { ...pick, entries: [target] };
        } else if (first.edge !== target.edge || first.index !== target.index) {
          powerPick = null;
          void context.sendCommand(GAME_COMMANDS.usePower, {
            power: 'double',
            entries: [first, target],
          });
        } else return;
      }
      render();
    },
    chooseSide: (side) => {
      void context.sendCommand(GAME_COMMANDS.chooseSide, { side });
    },
    addBot: (side) => {
      void context.sendCommand(GAME_COMMANDS.addBot, { side });
    },
    removeBot: (side) => {
      void context.sendCommand(GAME_COMMANDS.removeBot, { side });
    },
    chooseBotLevel: (seat, level) => {
      void context.sendCommand(GAME_COMMANDS.setBotLevel, { seat, level });
    },
    sendHint: (hint) => {
      void context.sendCommand(GAME_COMMANDS.setHint, hint);
    },
    sendReaction: (reaction) => {
      void context.sendCommand(GAME_COMMANDS.sendReaction, { reaction });
    },
    push: (edge: Edge, index: number) => {
      void context.sendCommand(GAME_COMMANDS.push, { edge, index });
    },
    place: (cell) => {
      void context.sendCommand(GAME_COMMANDS.place, { cell });
    },
    chooseGame: (game) => {
      void context.sendCommand(GAME_COMMANDS.setGame, { game });
    },
    startMatch: () => {
      void context.sendCommand(GAME_COMMANDS.start, {});
    },
    chooseMode: (mode) => {
      void context.sendCommand(GAME_COMMANDS.setMode, { mode });
    },
    choosePushStyle: (style) => {
      void context.sendCommand(GAME_COMMANDS.setPushStyle, { style });
    },
    chooseTurnTime: (seconds) => {
      void context.sendCommand(GAME_COMMANDS.setTurnTime, { seconds });
    },
    chooseMoveLimit: (limit) => {
      void context.sendCommand(GAME_COMMANDS.setMoveLimit, { limit });
    },
    chooseSize: (size) => {
      void context.sendCommand(GAME_COMMANDS.setSize, { size });
    },
    applyPreset: (changes) => {
      // One after another and not at once: the mode and the limit depend on the game the room has by then.
      const steps: [string, object][] = [];
      if (changes.game !== undefined) steps.push([GAME_COMMANDS.setGame, { game: changes.game }]);
      if (changes.mode !== undefined) steps.push([GAME_COMMANDS.setMode, { mode: changes.mode }]);
      if (changes.size !== undefined) steps.push([GAME_COMMANDS.setSize, { size: changes.size }]);
      if (changes.seconds !== undefined)
        steps.push([GAME_COMMANDS.setTurnTime, { seconds: changes.seconds }]);
      if (changes.limit !== undefined)
        steps.push([GAME_COMMANDS.setMoveLimit, { limit: changes.limit }]);
      void (async () => {
        for (const [command, payload] of steps) {
          const result = await context.sendCommand(command, payload);
          if (!result.ok) return;
        }
      })();
    },
    nextMatch: () => {
      void context.sendCommand(GAME_COMMANDS.nextMatch, {});
    },
    confirmHostAction: (action) => {
      void confirmDialog(
        element,
        {
          title: t(`tictaccrazy.host.${action}ConfirmTitle`),
          body: t(`tictaccrazy.host.${action}ConfirmBody`),
          confirmLabel: t(`tictaccrazy.host.${action}Confirm`),
          cancelLabel: t('tictaccrazy.dialog.cancel'),
        },
        unmounted.signal,
      ).then((confirmed) => {
        if (!confirmed) return;
        const command = action === 'restart' ? GAME_COMMANDS.restart : GAME_COMMANDS.backToLobby;
        void context.sendCommand(command, {});
      });
    },
  };

  // One reaction bar for the whole life of the screen, so its cooldown ring survives the redraw of each new state.
  const reactionBar = createReactionBar(doc, { t, onSend: actions.sendReaction });

  // The preview is a choice of this player only: kept in this browser, never sent to the server.
  const previewSetting = previewPreference(doc);
  let previewOn = previewSetting.get();
  // So are the letters and numbers around the board: drawn or not, only on this screen.
  const coordinatesSetting = coordinatesPreference(doc);
  let coordinatesOn = coordinatesSetting.get();
  // Sound is also this player's own choice: the effects play here and nowhere else.
  const soundSetting = soundPreference(doc);
  let soundOn = soundSetting.get();
  const sound = createSound(doc);

  // The server publishes the time left at the moment of each state; the screen counts down from when it received it.
  let anchorState: GamePublicState | null = null;
  let anchorAt = 0;
  let timer: Timer | null = null;
  let board: BoardLike | null = null;
  // The last move already drawn: a move slides its line once, not again on every later state or on the first render.
  let drawnMove: string | null | undefined;

  // The player of the turn hears the last seconds of the move; each second is heard once.
  let tickedSecond: number | null = null;

  function paintTimer(): void {
    if (!timer || !anchorState) return;
    const left = (anchorState.turnEndsInMs ?? 0) - (Date.now() - anchorAt);
    const seconds = Math.ceil(Math.max(0, left) / 1000);
    timer.paint(seconds);
    const myIndex = context.getSnapshot().privateState?.index ?? -1;
    if (!soundOn || anchorState.phase !== 'playing' || anchorState.turn !== myIndex) return;
    // A later turn starts again from a higher number; a state republished in the same turn must not tick twice.
    if (tickedSecond !== null && seconds > tickedSecond) tickedSecond = null;
    if (seconds === tickedSecond) return;
    tickedSecond = seconds;
    const effect = countdownEffect(seconds, urgentAt(anchorState.turnSeconds, FAST_URGENT_SECONDS));
    if (effect) sound.play([effect]);
  }

  // The host menu stays open across redraws; a press outside it closes it.
  let hostMenuOpen = false;
  const onPointerDown = (event: Event) => {
    if (!hostMenuOpen) return;
    if (event.target instanceof Element && event.target.closest('.vm-host-menu')) return;
    root.querySelector('.vm-host-menu')?.removeAttribute('open');
    hostMenuOpen = false;
  };
  doc.addEventListener('pointerdown', onPointerDown);

  const onKeyDown = (event: KeyboardEvent) => {
    // Space or Enter on a focused control (a switch, the host menu, a reaction, a button) activates that control: it
    // must not also push a mark. Only the board itself takes the keys.
    if (event.target instanceof HTMLElement) {
      const control = event.target.closest(
        'button, summary, a, input, select, textarea, [role="switch"]',
      );
      if (control && !board?.node.contains(control)) return;
    }
    board?.handleKey(event);
  };
  doc.defaultView?.addEventListener('keydown', onKeyDown);

  const render = () => {
    const snapshot = context.getSnapshot();
    const state = snapshot.publicState;
    const nodes: HTMLElement[] = [];
    const previousSelection = board?.selection() ?? null;
    timer = null;
    board = null;
    if (state !== anchorState) {
      anchorState = state;
      anchorAt = Date.now();
    }
    if (powerPick) {
      const index = snapshot.privateState?.index ?? -1;
      const side = state?.players[index]?.side ?? null;
      const held = state && side ? state.powers?.[side] : undefined;
      const myTurn = state !== null && state.phase === 'playing' && state.turn === index;
      if (!myTurn || !held || held.used) powerPick = null;
    }
    if (state) {
      const myIndex = snapshot.privateState?.index ?? -1;
      const isHost = snapshot.privateState?.host === true;
      if (state.phase === 'lobby') {
        nodes.push(renderLobby(doc, { state, myIndex, isPlayer, isHost, t, actions }));
      } else {
        const moveKey = state.lastMove ? JSON.stringify(state.lastMove) : null;
        const animate = drawnMove !== undefined && moveKey !== drawnMove;
        drawnMove = moveKey;
        // A move that just arrived is heard once, not again on later states or when the screen first opens.
        if (animate && soundOn) sound.play(effectsFor(state));
        const match = renderMatch(doc, {
          state,
          myIndex,
          isPlayer,
          isHost,
          animate,
          hint: snapshot.privateState?.hint ?? null,
          hostMenu: {
            open: hostMenuOpen,
            onToggle: (open) => {
              hostMenuOpen = open;
            },
          },
          powerPick,
          selection: previousSelection,
          preview: {
            enabled: previewOn,
            onChange: (enabled) => {
              previewOn = enabled;
              previewSetting.set(enabled);
              board?.setPreview(enabled);
            },
          },
          coordinates: {
            enabled: coordinatesOn,
            onChange: (enabled) => {
              coordinatesOn = enabled;
              coordinatesSetting.set(enabled);
              board?.node.classList.toggle('vm-board-coords', enabled);
            },
          },
          sound: {
            enabled: soundOn,
            onChange: (enabled) => {
              soundOn = enabled;
              soundSetting.set(enabled);
            },
          },
          t,
          actions,
        });
        ({ board, timer } = match);
        nodes.push(...match.nodes);
        paintTimer();
      }
    }
    if (!isPlayer && viewer.isHost) {
      nodes.push(el(doc, 'p', 'vm-muted', t('tictaccrazy.game.hostOnly')));
    }
    reactionFeed.update(state, t);
    // Reactions belong to the match: the lobby has no use for them yet.
    const showBar = state !== null && isPlayer && state.phase !== 'lobby';
    if (showBar) nodes.push(reactionBar.node);
    const mine = snapshot.privateState?.side ?? null;
    const myIndex = snapshot.privateState?.index ?? -1;
    // My turn paints a phone screen in my team's colour (see `MATCH_CSS`).
    const myTurn = state?.phase === 'playing' && myIndex >= 0 && state.turn === myIndex;
    root.className = `vm-root${mine ? ` vm-me-${mine}` : ''}${myTurn ? ' vm-turn-me' : ''}`;
    root.replaceChildren(...nodes);
    // Moving the bar restarted its cooldown ring: put it back where it was.
    if (showBar) reactionBar.refresh();
  };
  const unsubscribe = context.subscribe(render);
  render();
  const tick = setInterval(paintTimer, 250);

  return () => {
    unmounted.abort();
    clearInterval(tick);
    doc.defaultView?.removeEventListener('keydown', onKeyDown);
    doc.removeEventListener('pointerdown', onPointerDown);
    unsubscribe();
    reactionFeed.dispose();
    reactionBar.dispose();
    style.remove();
    root.remove();
  };
}
