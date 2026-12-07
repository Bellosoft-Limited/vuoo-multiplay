// The phone screen (ADR-0008): player mode when the connection has a seat, host mode when it has host rights,
// both when the owner also plays. It owns its waiting screen. Every rule stays on the server: the phone only sends
// `bandeja.tap` and renders what it receives.
import type { ExperienceUiContext } from '@vuoo/experience-sdk/client';

import {
  BANDEJA_COMMANDS,
  type BandejaPrivateState,
  type BandejaPublicState,
} from '../contracts.js';
import { BASE_CSS, createSharedView, el } from './shared-view.js';

type Context = ExperienceUiContext<BandejaPublicState, BandejaPrivateState>;

const CSS = `${BASE_CSS}
.bdj-host { display: flex; align-items: center; justify-content: space-between; gap: .5rem; }
.bdj-host .bdj-btn { padding: .5rem 1rem; }
.bdj-play { display: grid; justify-items: center; gap: .5rem; text-align: center; }
.bdj-tap { width: min(60vw, 16rem); aspect-ratio: 1; border-radius: 50%; font-size: 2rem; touch-action: manipulation; }
`;

export interface ControllerOptions {
  /** Show the shared view (total and ranking) on the phone. */
  shared: boolean;
}

export function mountBandejaController(
  element: HTMLElement,
  context: Context,
  options: ControllerOptions,
): () => void {
  const doc = element.ownerDocument;
  const { t, viewer } = context;
  const isPlayer = viewer.participantId !== null;

  const style = el(doc, 'style');
  style.textContent = CSS;
  const root = el(doc, 'div', 'bdj-root');
  root.dataset.testid = 'bandeja-controller';

  // Host bar: shown to whoever has host rights. With a big screen, the creator watches the Display and runs the
  // host actions from the room settings; with none, this phone is the creator's screen.
  const hostBar = el(doc, 'div', 'bdj-host');
  hostBar.hidden = !viewer.isHost;
  const hostInfo = el(doc, 'span');
  const newRound = el(doc, 'button', 'bdj-btn', t('bandeja.admin.newRound'));
  newRound.type = 'button';
  hostBar.append(hostInfo, newRound);

  const waiting = el(doc, 'p', 'bdj-muted', t('bandeja.controller.waiting'));

  // Player area: the button and the player's own score, from the private state.
  const play = el(doc, 'div', 'bdj-play');
  play.hidden = !isPlayer;
  const tap = el(doc, 'button', 'bdj-btn bdj-tap', t('bandeja.controller.tap'));
  tap.type = 'button';
  const mine = el(doc, 'p', 'bdj-total', '0');
  play.append(tap, el(doc, 'p', 'bdj-muted', t('bandeja.controller.myTaps')), mine);

  const hostOnly = el(doc, 'p', 'bdj-muted', t('bandeja.controller.hostOnly'));
  hostOnly.hidden = isPlayer || !viewer.isHost;

  const shared = createSharedView(doc, context);
  shared.element.hidden = !options.shared;

  root.append(hostBar, waiting, play, hostOnly, shared.element);
  element.append(style, root);

  const onTap = () => {
    // A refused tap (too fast) changes nothing on screen: the score comes only from the server.
    void context.sendCommand(BANDEJA_COMMANDS.tap, {});
  };
  const onNewRound = () => {
    if (doc.defaultView?.confirm(t('bandeja.admin.confirmTitle')) === false) return;
    void context.sendCommand(BANDEJA_COMMANDS.roundReset, {});
  };
  tap.addEventListener('pointerdown', onTap);
  newRound.addEventListener('click', onNewRound);

  const render = () => {
    const snapshot = context.getSnapshot();
    const running = snapshot.instanceStatus === 'RUNNING';
    waiting.hidden = running;
    tap.disabled = !running;
    newRound.disabled = !running;
    const state = snapshot.publicState;
    hostInfo.textContent = t('bandeja.admin.round', { number: state?.roundNumber ?? 1 });
    mine.textContent = (snapshot.privateState?.taps ?? 0).toLocaleString(context.locale);
    shared.render(state);
  };
  const unsubscribe = context.subscribe(render);
  render();

  return () => {
    unsubscribe();
    tap.removeEventListener('pointerdown', onTap);
    newRound.removeEventListener('click', onNewRound);
    style.remove();
    root.remove();
  };
}
