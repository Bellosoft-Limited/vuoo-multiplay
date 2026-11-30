// `display` entrypoint (docs/experience-sdk.md §10.1, ADR-0009): the big screen. It renders only the public state
// and places the join QR Code from `context.join`: large while nobody plays, small during play. Delete this file
// when `presentation.display` is `none`.
import {
  createJoinQr,
  type ExperienceUiContext,
  type MountExperienceUi,
} from '@vuoo/experience-sdk/client';

import type { TemplatePublicState } from '../contracts.js';
import { BASE_CSS, createSharedView, el } from './shared-view.js';

const CSS = `${BASE_CSS}
.tpl-display { flex-direction: row; gap: 3rem; padding: 3rem; font-size: 1.5rem; }
.tpl-display .tpl-total { font-size: 6rem; }
.tpl-join { display: grid; justify-items: center; align-content: start; gap: .5rem; background: #fff; color: #0f172a;
  padding: 1rem; border-radius: 1rem; }
.tpl-join svg { display: block; width: 100%; height: auto; }
.tpl-join[data-size='large'] { width: min(60vh, 40vw); }
.tpl-join[data-size='small'] { width: min(25vh, 16vw); font-size: 1rem; }
`;

function mountTemplateDisplay(
  element: HTMLElement,
  context: ExperienceUiContext<TemplatePublicState>,
): () => void {
  const doc = element.ownerDocument;
  const { t } = context;

  const style = el(doc, 'style');
  style.textContent = CSS;
  const root = el(doc, 'div', 'tpl-root tpl-display');
  root.dataset.testid = 'template-display';

  const join = el(doc, 'div', 'tpl-join');
  if (context.join) {
    join.append(
      el(doc, 'b', '', t('template.display.joinTitle')),
      createJoinQr(
        doc,
        context.join.url,
        t('template.display.joinQrLabel', { url: context.join.url }),
      ),
      el(doc, 'span', '', t('template.display.joinCode', { code: context.join.publicCode })),
    );
  } else {
    join.hidden = true;
  }

  const shared = createSharedView(doc, context);
  root.append(join, shared.element);
  element.append(style, root);

  const render = () => {
    const state = context.getSnapshot().publicState;
    join.dataset.size = (state?.players ?? 0) > 0 ? 'small' : 'large';
    shared.render(state);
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
  mountTemplateDisplay(element, context as ExperienceUiContext<TemplatePublicState>);

export { catalogs } from '../catalogs.js';
