// The phone screen (ADR-0008): player mode when the connection has a seat, host mode when it has host rights,
// both when the owner also plays. It owns its waiting screen. Every rule stays on the server: the phone only sends
// `template.tap` and renders what it receives.
import type { ExperienceUiContext } from '@vuoo/experience-sdk/client';

import {
  TEMPLATE_COMMANDS,
  type TemplatePrivateState,
  type TemplatePublicState,
} from '../contracts.js';
import { BASE_CSS, createSharedView, el } from './shared-view.js';

type Context = ExperienceUiContext<TemplatePublicState, TemplatePrivateState>;

const CSS = `${BASE_CSS}
.tpl-host { display: flex; align-items: center; justify-content: space-between; gap: .5rem; }
.tpl-host .tpl-btn { padding: .5rem 1rem; }
.tpl-play { display: grid; justify-items: center; gap: .5rem; text-align: center; }
.tpl-tap { width: min(60vw, 16rem); aspect-ratio: 1; border-radius: 50%; font-size: 2rem; touch-action: manipulation; }
`;

export interface ControllerOptions {
  /** Show the shared view (total and ranking) on the phone. */
  shared: boolean;
}

export function mountTemplateController(
  element: HTMLElement,
  context: Context,
  options: ControllerOptions,
): () => void {
  const doc = element.ownerDocument;
  const { t, viewer } = context;
  const isPlayer = viewer.participantId !== null;

  const style = el(doc, 'style');
  style.textContent = CSS;
  const root = el(doc, 'div', 'tpl-root');
  root.dataset.testid = 'template-controller';

  // Host bar: shown to whoever has host rights. With a big screen, the creator watches the Display and runs the
  // host actions from the room settings; with none, this phone is the creator's screen.
  const hostBar = el(doc, 'div', 'tpl-host');
  hostBar.hidden = !viewer.isHost;
  const hostInfo = el(doc, 'span');
  const newRound = el(doc, 'button', 'tpl-btn', t('template.admin.newRound'));
  newRound.type = 'button';
  hostBar.append(hostInfo, newRound);

  const waiting = el(doc, 'p', 'tpl-muted', t('template.controller.waiting'));

  // Player area: the button and the player's own score, from the private state.
  const play = el(doc, 'div', 'tpl-play');
  play.hidden = !isPlayer;
  const tap = el(doc, 'button', 'tpl-btn tpl-tap', t('template.controller.tap'));
  tap.type = 'button';
  const mine = el(doc, 'p', 'tpl-total', '0');
  play.append(tap, el(doc, 'p', 'tpl-muted', t('template.controller.myTaps')), mine);

  const hostOnly = el(doc, 'p', 'tpl-muted', t('template.controller.hostOnly'));
  hostOnly.hidden = isPlayer || !viewer.isHost;

  const shared = createSharedView(doc, context);
  shared.element.hidden = !options.shared;

  root.append(hostBar, waiting, play, hostOnly, shared.element);
  element.append(style, root);

  const onTap = () => {
    // A refused tap (too fast) changes nothing on screen: the score comes only from the server.
    void context.sendCommand(TEMPLATE_COMMANDS.tap, {});
  };
  const onNewRound = () => {
    if (doc.defaultView?.confirm(t('template.admin.confirmTitle')) === false) return;
    void context.sendCommand(TEMPLATE_COMMANDS.roundReset, {});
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
    hostInfo.textContent = t('template.admin.round', { number: state?.roundNumber ?? 1 });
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
