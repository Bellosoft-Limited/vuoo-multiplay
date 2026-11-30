// The shared view (total and ranking), built from the public state only. The Display shows it large; the phone
// shows it too when there may be no big screen (`SHARED_ON_PHONE` in `controller.ts`).
import type { ExperienceUiContext } from '@vuoo/experience-sdk/client';

import type { TemplatePublicState } from '../contracts.js';

export function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className = '',
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export interface SharedView {
  element: HTMLElement;
  render(state: TemplatePublicState | null): void;
}

export function createSharedView(
  doc: Document,
  context: Pick<ExperienceUiContext, 't' | 'locale'>,
): SharedView {
  const { t } = context;
  const element = el(doc, 'section', 'tpl-shared');
  element.setAttribute('aria-label', t('template.shared.ranking'));
  const round = el(doc, 'p', 'tpl-muted');
  const totalLabel = el(doc, 'p', 'tpl-muted', t('template.shared.total'));
  const total = el(doc, 'p', 'tpl-total', '0');
  const empty = el(doc, 'p', 'tpl-muted', t('template.shared.empty'));
  const list = el(doc, 'ol', 'tpl-ranking');
  element.append(round, totalLabel, total, empty, list);

  return {
    element,
    render(state) {
      round.textContent = t('template.admin.round', { number: state?.roundNumber ?? 1 });
      total.textContent = (state?.total ?? 0).toLocaleString(context.locale);
      const rows = state?.ranking ?? [];
      empty.hidden = rows.length > 0;
      list.replaceChildren(
        ...rows.map((row) => {
          const item = el(doc, 'li', row.online ? '' : 'tpl-offline');
          item.append(
            el(doc, 'span', '', row.nickname),
            el(doc, 'span', 'tpl-muted', t('template.shared.taps', { count: row.taps })),
          );
          return item;
        }),
      );
    },
  };
}

export const BASE_CSS = `
.tpl-root { position: absolute; inset: 0; display: flex; flex-direction: column; gap: 1rem; padding: 1rem;
  overflow: auto; background: #0f172a; color: #f8fafc; font-family: system-ui, sans-serif; }
.tpl-muted { color: #94a3b8; margin: 0; }
.tpl-total { font-size: 2.5rem; font-weight: 700; margin: 0; }
.tpl-shared { display: grid; gap: .25rem; }
.tpl-ranking { margin: .5rem 0 0; padding-left: 1.5rem; display: grid; gap: .25rem; }
.tpl-ranking li span + span { margin-left: .5rem; }
.tpl-offline { opacity: .5; }
.tpl-btn { border: 0; border-radius: 1rem; background: #38bdf8; color: #0f172a; font-weight: 700; cursor: pointer; }
`;
