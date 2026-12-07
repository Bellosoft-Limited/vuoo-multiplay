// `display` entrypoint (docs/experience-sdk.md §10.1, ADR-0009): the big screen. It renders only the public state
// and places the join QR Code from `context.join`: large in the lobby, small during a match. A status screen for
// now: the match phase, the pair's score and the clock.
import {
  createJoinQr,
  type ExperienceUiContext,
  type MountExperienceUi,
} from '@vuoo/experience-sdk/client';

import type { BandejaPublicState } from '../contracts.js';
import { el } from './dom.js';

const CSS = `
.bdj-root { position: absolute; inset: 0; display: flex; flex-direction: column; gap: 1rem; padding: 1rem;
  overflow: auto; background: #0f172a; color: #f8fafc; font-family: system-ui, sans-serif; }
.bdj-muted { color: #94a3b8; margin: 0; }
.bdj-total { font-size: 2.5rem; font-weight: 700; margin: 0; }
.bdj-display { flex-direction: row; gap: 3rem; padding: 3rem; font-size: 1.5rem; }
.bdj-display .bdj-total { font-size: 6rem; }
.bdj-join { display: grid; justify-items: center; align-content: start; gap: .5rem; background: #fff; color: #0f172a;
  padding: 1rem; border-radius: 1rem; }
.bdj-join svg { display: block; width: 100%; height: auto; }
.bdj-join[data-size='large'] { width: min(60vh, 40vw); }
.bdj-join[data-size='small'] { width: min(25vh, 16vw); font-size: 1rem; }
`;

function mountBandejaDisplay(
  element: HTMLElement,
  context: ExperienceUiContext<BandejaPublicState>,
): () => void {
  const doc = element.ownerDocument;
  const { t } = context;

  const style = el(doc, 'style');
  style.textContent = CSS;
  const root = el(doc, 'div', 'bdj-root bdj-display');
  root.dataset.testid = 'bandeja-display';

  const join = el(doc, 'div', 'bdj-join');
  if (context.join) {
    join.append(
      el(doc, 'b', '', t('bandeja.display.joinTitle')),
      createJoinQr(
        doc,
        context.join.url,
        t('bandeja.display.joinQrLabel', { url: context.join.url }),
      ),
      el(doc, 'span', '', t('bandeja.display.joinCode', { code: context.join.publicCode })),
    );
  } else {
    join.hidden = true;
  }

  const status = el(doc, 'div');
  const phase = el(doc, 'p', 'bdj-muted');
  const score = el(doc, 'p', 'bdj-total');
  const clock = el(doc, 'p', 'bdj-muted');
  status.append(phase, score, clock);
  root.append(join, status);
  element.append(style, root);

  const render = () => {
    const state = context.getSnapshot().publicState;
    join.dataset.size = !state || state.phase === 'lobby' ? 'large' : 'small';
    phase.textContent = t(`bandeja.phase.${state?.phase ?? 'lobby'}`);
    score.textContent = t('bandeja.display.score', { score: state?.score ?? 0 });
    clock.textContent = t('bandeja.display.clock', {
      seconds: Math.ceil((state?.remainingMs ?? 0) / 1000),
    });
  };
  const unsubscribe = context.subscribe(render);
  render();

  return () => {
    unsubscribe();
    style.remove();
    root.remove();
  };
}

export const mount: MountExperienceUi = (element, context) =>
  mountBandejaDisplay(element, context as ExperienceUiContext<BandejaPublicState>);

export { catalogs } from '../catalogs.js';
