// The shared view (total and ranking), built from the public state only. The Display shows it large; the phone
// shows it too when there may be no big screen (`SHARED_ON_PHONE` in `controller.ts`).
import type { ExperienceUiContext } from '@vuoo/experience-sdk/client';

import type { BandejaPublicState } from '../contracts.js';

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
  render(state: BandejaPublicState | null): void;
}

export function createSharedView(
  doc: Document,
  context: Pick<ExperienceUiContext, 't' | 'locale'>,
): SharedView {
  const { t } = context;
  const element = el(doc, 'section', 'bdj-shared');
  element.setAttribute('aria-label', t('bandeja.shared.ranking'));
  const round = el(doc, 'p', 'bdj-muted');
  const totalLabel = el(doc, 'p', 'bdj-muted', t('bandeja.shared.total'));
  const total = el(doc, 'p', 'bdj-total', '0');
  const empty = el(doc, 'p', 'bdj-muted', t('bandeja.shared.empty'));
  const list = el(doc, 'ol', 'bdj-ranking');
  element.append(round, totalLabel, total, empty, list);

  return {
    element,
    render(state) {
      round.textContent = t('bandeja.admin.round', { number: state?.roundNumber ?? 1 });
      total.textContent = (state?.total ?? 0).toLocaleString(context.locale);
      const rows = state?.ranking ?? [];
      empty.hidden = rows.length > 0;
      list.replaceChildren(
        ...rows.map((row) => {
          const item = el(doc, 'li', row.online ? '' : 'bdj-offline');
          item.append(
            el(doc, 'span', '', row.nickname),
            el(doc, 'span', 'bdj-muted', t('bandeja.shared.taps', { count: row.taps })),
          );
          return item;
        }),
      );
    },
  };
}

export const BASE_CSS = `
.bdj-root { position: absolute; inset: 0; display: flex; flex-direction: column; gap: 1rem; padding: 1rem;
  overflow: auto; background: #0f172a; color: #f8fafc; font-family: system-ui, sans-serif; }
.bdj-muted { color: #94a3b8; margin: 0; }
.bdj-total { font-size: 2.5rem; font-weight: 700; margin: 0; }
.bdj-shared { display: grid; gap: .25rem; }
.bdj-ranking { margin: .5rem 0 0; padding-left: 1.5rem; display: grid; gap: .25rem; }
.bdj-ranking li span + span { margin-left: .5rem; }
.bdj-offline { opacity: .5; }
.bdj-btn { border: 0; border-radius: 1rem; background: #38bdf8; color: #0f172a; font-weight: 700; cursor: pointer; }
`;
