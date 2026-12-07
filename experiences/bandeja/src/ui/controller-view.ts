// The phone screen (ADR-0008). A status screen for now: the player's side and the match phase, from the state the
// server publishes. Every rule stays on the server.
import type { ExperienceUiContext } from '@vuoo/experience-sdk/client';

import type { BandejaPrivateState, BandejaPublicState } from '../contracts.js';
import { BASE_CSS, el } from './dom.js';

type Context = ExperienceUiContext<BandejaPublicState, BandejaPrivateState>;

export function mountBandejaController(element: HTMLElement, context: Context): () => void {
  const doc = element.ownerDocument;
  const { t } = context;

  const style = el(doc, 'style');
  style.textContent = BASE_CSS;
  const root = el(doc, 'div', 'bdj-root');
  root.dataset.testid = 'bandeja-controller';
  const side = el(doc, 'p', 'bdj-total');
  const phase = el(doc, 'p', 'bdj-muted');
  root.append(side, phase);
  element.append(style, root);

  const render = () => {
    const snapshot = context.getSnapshot();
    const mine = snapshot.privateState?.side ?? null;
    side.textContent = mine ? t(`bandeja.side.${mine}`) : t('bandeja.controller.noSeat');
    phase.textContent = t(`bandeja.phase.${snapshot.publicState?.phase ?? 'lobby'}`);
  };
  const unsubscribe = context.subscribe(render);
  render();

  return () => {
    unsubscribe();
    style.remove();
    root.remove();
  };
}
