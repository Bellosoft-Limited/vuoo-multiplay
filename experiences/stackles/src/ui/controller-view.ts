import type { ExperienceUiContext } from '@vuoo/experience-sdk/client';

import type { StacklesKey } from '../catalogs.js';
import {
  colorOf,
  maskOf,
  viewOf,
  type ButtonName,
  type ControllerView,
} from './controller-model.js';
import { createInputSender } from './input-sender.js';

// Stackles Controller: landscape, three big zones (left, right, jump) and the player badge. The screen
// only sends button intentions and shows what the server published; it never decides state. Text goes
// through `t()` and is set with `textContent`. Pointer events only (no `click`), so touches feel instant.

const CSS = `
.stk-root {
  position: fixed; inset: 0; display: flex; flex-direction: column;
  box-sizing: border-box; background: #F5F6F8; color: #3E434A;
  font-family: Nunito, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; font-weight: 700;
  padding: max(8px, env(safe-area-inset-top)) max(16px, env(safe-area-inset-right))
    max(8px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left));
  user-select: none; -webkit-user-select: none; touch-action: none; -webkit-touch-callout: none;
}
.stk-root[hidden], .stk-pad[hidden], .stk-message[hidden], .stk-note[hidden], .stk-rotate[hidden] { display: none; }
.stk-badge {
  display: flex; align-items: center; justify-content: center; gap: 12px; flex: 0 0 auto;
  align-self: center; min-width: 96px; padding: 4px 20px; border-radius: 16px;
  font-size: clamp(28px, 8dvh, 52px); font-weight: 800; color: #3E434A;
  background: var(--stk-face); box-shadow: 0 4px 0 var(--stk-shade);
}
.stk-badge[hidden] { display: none; }
.stk-pad { display: flex; flex: 1; align-items: stretch; justify-content: space-between; gap: 16px; padding-top: 12px; min-height: 0; }
.stk-moves { display: flex; flex: 1.1; gap: 16px; }
.stk-jump-zone { display: flex; flex: 1; }
.stk-btn {
  position: relative; display: flex; flex: 1; align-items: center; justify-content: center;
  border: 0; border-radius: 24px; background: #fff; color: #3E434A; padding: 0;
  box-shadow: inset 0 0 0 2px #E3E6EA, 0 6px 0 #E3E6EA; transition: transform 0.06s, box-shadow 0.06s;
  touch-action: none; margin-bottom: 6px;
}
.stk-btn svg { width: 38%; height: 38%; pointer-events: none; }
.stk-btn[data-primary='true'] { background: #4F5BE8; color: #fff; box-shadow: 0 6px 0 #3A44B9; }
.stk-btn[data-down='true'] { transform: translateY(6px); box-shadow: inset 0 0 0 2px #E3E6EA, 0 0 0 #E3E6EA; }
.stk-btn[data-primary='true'][data-down='true'] { box-shadow: 0 0 0 #3A44B9; }
.stk-message {
  position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center;
  justify-content: center; gap: 12px; padding: 0 32px; text-align: center; background: #F5F6F8;
}
.stk-message h1 { margin: 0; font-size: clamp(26px, 6dvh, 40px); font-weight: 800; }
.stk-message p { margin: 0; color: #6E747C; font-size: clamp(16px, 3.4dvh, 22px); }
.stk-note {
  position: absolute; left: 16px; right: 16px; top: max(6px, env(safe-area-inset-top)); padding: 6px 12px;
  border-radius: 12px; background: #FFF5D3; color: #6E5200; text-align: center; font-size: 14px;
}
.stk-rotate {
  position: absolute; inset: 0; display: none; flex-direction: column; align-items: center;
  justify-content: center; gap: 12px; background: #F5F6F8; text-align: center; font-size: 20px; padding: 0 24px;
}
@media (orientation: portrait) { .stk-rotate { display: flex; } }
@media (prefers-reduced-motion: reduce) { .stk-btn { transition: none; } }
`;

function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className: string,
): HTMLElementTagNameMap[K] {
  const element = doc.createElement(tag);
  element.className = className;
  return element;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Rounded triangle pointing in `rotation` degrees (0 = up), built from one path with round joins. */
function triangle(doc: Document, rotation: number): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 40 40');
  svg.setAttribute('aria-hidden', 'true');
  const path = doc.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', 'M20 8L33 30H7Z');
  path.setAttribute('fill', 'currentColor');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '6');
  path.setAttribute('stroke-linejoin', 'round');
  path.setAttribute('transform', `rotate(${String(rotation)} 20 20)`);
  svg.append(path);
  return svg;
}

const NO_CONTEXT_MENU = (event: Event) => {
  event.preventDefault();
};

/** Mounts the Controller in `element`; returns the unmount function that removes everything it created. */
export function mountStacklesController(
  element: HTMLElement,
  context: ExperienceUiContext,
): () => void {
  const doc = element.ownerDocument;
  const t = (key: StacklesKey, params?: Record<string, string | number>) => context.t(key, params);
  const participantId = context.me?.participantId ?? '';

  const style = doc.createElement('style');
  style.textContent = CSS;
  const root = el(doc, 'div', 'stk-root');
  root.dataset.testid = 'stackles-controller';

  const badge = el(doc, 'div', 'stk-badge');
  const pad = el(doc, 'div', 'stk-pad');
  const message = el(doc, 'div', 'stk-message');
  const messageTitle = doc.createElement('h1');
  const messageBody = doc.createElement('p');
  message.append(messageTitle, messageBody);
  const note = el(doc, 'div', 'stk-note');
  note.textContent = t('stackles.controller.reconnecting');
  const rotate = el(doc, 'div', 'stk-rotate');
  rotate.textContent = t('stackles.controller.rotatePhone');

  const held = new Map<number, ButtonName>();
  const buttons = new Map<ButtonName, HTMLButtonElement>();

  const sender = createInputSender({
    send: (type, payload) => context.sendCommand(type, payload),
    now: () => Date.now(),
    setTimer: (run, ms) => setTimeout(run, ms),
    clearTimer: (handle) => {
      clearTimeout(handle as ReturnType<typeof setTimeout>);
    },
  });

  function refreshButtons(): void {
    const down = new Set(held.values());
    for (const [name, button] of buttons) button.dataset.down = String(down.has(name));
    sender.set(maskOf(down));
  }

  function makeButton(
    name: ButtonName,
    labelKey: StacklesKey,
    icon: SVGSVGElement,
    primary: boolean,
  ) {
    const button = el(doc, 'button', 'stk-btn');
    button.type = 'button';
    button.dataset.button = name;
    button.dataset.primary = String(primary);
    button.dataset.down = 'false';
    button.setAttribute('aria-label', t(labelKey));
    button.append(icon);
    button.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      try {
        button.setPointerCapture(event.pointerId);
      } catch {
        // Not every environment supports capture; the move/up listeners below still work.
      }
      held.set(event.pointerId, name);
      refreshButtons();
      if (name === 'jump') if ('vibrate' in navigator) navigator.vibrate(12);
    });
    const release = (event: PointerEvent) => {
      if (held.delete(event.pointerId)) refreshButtons();
    };
    button.addEventListener('pointerup', release);
    button.addEventListener('pointercancel', release);
    button.addEventListener('lostpointercapture', release);
    button.addEventListener('contextmenu', NO_CONTEXT_MENU);
    buttons.set(name, button);
    return button;
  }

  const moves = el(doc, 'div', 'stk-moves');
  moves.append(
    makeButton('left', 'stackles.controller.left', triangle(doc, -90), false),
    makeButton('right', 'stackles.controller.right', triangle(doc, 90), false),
  );
  const jumpZone = el(doc, 'div', 'stk-jump-zone');
  jumpZone.append(makeButton('jump', 'stackles.controller.jump', triangle(doc, 0), true));
  pad.append(moves, jumpZone);
  root.append(badge, pad, message, note, rotate);
  element.append(style, root);

  let shown: string | undefined;
  function render(): void {
    const view: ControllerView = viewOf(context.getSnapshot(), participantId);
    note.hidden = !view.reconnecting;
    const key = `${view.screen}:${String(view.n)}:${String(view.queuePosition)}`;
    if (key === shown) return;
    shown = key;
    const playing = view.screen === 'playing';
    pad.hidden = !playing;
    message.hidden = playing || view.screen === 'connecting';
    badge.hidden = view.n === 0;
    if (view.n > 0) {
      const colors = colorOf(view.n);
      root.style.setProperty('--stk-face', colors.face);
      root.style.setProperty('--stk-shade', colors.shade);
      badge.textContent = String(view.n);
      badge.setAttribute('aria-label', t('stackles.controller.playerLabel', { number: view.n }));
    }
    if (!playing) {
      held.clear();
      refreshButtons();
    }
    if (view.screen === 'lobby') {
      messageTitle.textContent = t('stackles.controller.waitingTitle');
      messageBody.textContent = t('stackles.controller.waitingBody');
    } else if (view.screen === 'queue') {
      messageTitle.textContent = t('stackles.controller.queueTitle');
      messageBody.textContent = t('stackles.controller.queueBody', {
        position: view.queuePosition,
      });
    } else if (view.screen === 'complete') {
      messageTitle.textContent = t('stackles.controller.completeTitle');
      messageBody.textContent = t('stackles.controller.completeBody');
    }
  }

  render();
  const unsubscribe = context.subscribe(render);

  return () => {
    unsubscribe();
    sender.set(0);
    sender.dispose();
    style.remove();
    root.remove();
  };
}
