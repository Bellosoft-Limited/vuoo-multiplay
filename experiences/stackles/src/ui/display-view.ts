import { createJoinQr, type ExperienceUiContext } from '@vuoo/experience-sdk/client';

import type { StacklesKey } from '../catalogs.js';
import { LEVELS } from '../rules/levels.js';
import { colorOf } from './controller-model.js';
import { createStateBuffer, publicStateOf } from './display-model.js';
import { drawScene } from './display-render.js';

// Stackles Display: one canvas for the shared stage plus a small DOM HUD. It only draws what the server
// published (interpolated ~100 ms in the past) and decides nothing. Text goes through `t()`. The join QR Code
// (SDK 1.2, `context.join`) is large on the lobby overlay and a small card in the corner while a level runs.

const CSS = `
.stk-display { position: absolute; inset: 0; background: #F5F6F8; color: #3E434A;
  font-family: Nunito, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; font-weight: 700; overflow: hidden; }
.stk-display canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.stk-hud { position: absolute; left: 24px; top: 20px; right: 24px; display: flex; gap: 12px;
  align-items: center; flex-wrap: wrap; pointer-events: none; }
.stk-level { padding: 6px 16px; border-radius: 14px; background: #fff; box-shadow: 0 4px 0 #E3E6EA;
  font-size: clamp(18px, 3vh, 30px); font-weight: 800; }
.stk-chip { display: flex; align-items: center; gap: 8px; padding: 4px 14px 4px 6px; border-radius: 999px;
  background: #fff; box-shadow: 0 3px 0 #E3E6EA; font-size: clamp(14px, 2.4vh, 24px); }
.stk-chip b { display: flex; align-items: center; justify-content: center; min-width: 1.7em; height: 1.7em;
  border-radius: 10px; font-weight: 800; color: #3E434A; background: var(--stk-face); box-shadow: 0 3px 0 var(--stk-shade); }
.stk-chip[data-online='false'] { opacity: 0.45; }
.stk-queue { margin-left: auto; padding: 6px 16px; border-radius: 14px; background: #fff;
  box-shadow: 0 4px 0 #E3E6EA; font-size: clamp(14px, 2.4vh, 24px); }
.stk-queue[hidden], .stk-overlay[hidden], .stk-join[hidden], .stk-mini[hidden] { display: none; }
.stk-overlay { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center;
  justify-content: center; gap: 12px; background: rgba(245, 246, 248, 0.94); text-align: center; }
.stk-overlay h1 { margin: 0; font-size: clamp(32px, 8vh, 72px); font-weight: 800; }
.stk-overlay p { margin: 0; color: #6E747C; font-size: clamp(18px, 4vh, 36px); }
.stk-join { display: flex; flex-direction: column; align-items: center; gap: 0.6vh; padding: 1.6vh 2.4vh;
  border-radius: 20px; background: #fff; box-shadow: 0 6px 0 #E3E6EA; }
.stk-join svg { width: min(38vh, 30vw); height: auto; }
.stk-join b { font-size: clamp(18px, 3.4vh, 32px); font-weight: 800; color: #4F5BE8; }
.stk-url { font-family: ui-monospace, monospace; font-size: clamp(12px, 1.8vh, 18px); word-break: break-all; }
.stk-code { font-family: ui-monospace, monospace; font-size: clamp(18px, 3.4vh, 32px); letter-spacing: 0.25em; font-weight: 800; }
.stk-mini { position: absolute; right: 24px; bottom: 20px; display: grid; grid-template-columns: auto auto;
  align-items: center; gap: 12px; padding: 10px 14px; border-radius: 16px; background: #fff; box-shadow: 0 4px 0 #E3E6EA; }
.stk-mini svg { width: max(84px, 12vh); height: auto; }
.stk-mini div { display: flex; flex-direction: column; gap: 4px; }
.stk-mini b { font-size: clamp(14px, 2.2vh, 22px); font-weight: 800; color: #4F5BE8; }
`;

/** Mounts the Display in `element`; returns the unmount function that removes everything it created. */
export function mountStacklesDisplay(
  element: HTMLElement,
  context: ExperienceUiContext,
): () => void {
  const doc = element.ownerDocument;
  const win = doc.defaultView;
  const t = (key: StacklesKey, params?: Record<string, string | number>) => context.t(key, params);

  const style = doc.createElement('style');
  style.textContent = CSS;
  const root = doc.createElement('div');
  root.className = 'stk-display';
  root.dataset.testid = 'stackles-display';
  const canvas = doc.createElement('canvas');
  const hud = doc.createElement('div');
  hud.className = 'stk-hud';
  const levelLabel = doc.createElement('div');
  levelLabel.className = 'stk-level';
  const chips = doc.createElement('div');
  chips.style.display = 'contents';
  const queue = doc.createElement('div');
  queue.className = 'stk-queue';
  hud.append(levelLabel, chips, queue);
  const overlay = doc.createElement('div');
  overlay.className = 'stk-overlay';
  const overlayTitle = doc.createElement('h1');
  const overlayBody = doc.createElement('p');

  const join = context.join ?? null;
  const text = (tag: 'b' | 'span', className: string, content: string) => {
    const node = doc.createElement(tag);
    node.className = className;
    node.textContent = content;
    return node;
  };
  const bigJoin = doc.createElement('div');
  bigJoin.className = 'stk-join';
  bigJoin.dataset.testid = 'stackles-join';
  const miniJoin = doc.createElement('div');
  miniJoin.className = 'stk-mini';
  miniJoin.dataset.testid = 'stackles-join-mini';
  miniJoin.hidden = true;
  if (join) {
    const shortUrl = join.url.replace(/^https?:\/\//, '');
    const qrLabel = t('stackles.display.joinQrLabel', { url: join.url });
    const code = t('stackles.display.joinCode', {
      code: `${join.publicCode.slice(0, 3)} ${join.publicCode.slice(3)}`,
    });
    bigJoin.append(
      text('b', '', t('stackles.display.joinTitle')),
      createJoinQr(doc, join.url, qrLabel),
      text('span', 'stk-url', shortUrl),
      text('span', 'stk-code', code),
    );
    const miniText = doc.createElement('div');
    miniText.append(text('b', '', t('stackles.display.joinTitle')), text('span', 'stk-code', code));
    miniJoin.append(createJoinQr(doc, join.url, qrLabel), miniText);
  } else {
    bigJoin.hidden = true;
  }
  overlay.append(overlayTitle, overlayBody, bigJoin);
  root.append(canvas, hud, miniJoin, overlay);
  element.append(style, root);

  const buffer = createStateBuffer();
  let lastPublic: unknown;
  let hudKey = '';

  function readSnapshot(): void {
    const snapshot = context.getSnapshot();
    if (snapshot.publicState === lastPublic) return;
    lastPublic = snapshot.publicState;
    const state = publicStateOf(snapshot);
    if (!state) return;
    buffer.push(state, performance.now());

    const nicknames = new Map(snapshot.participants.map((p) => [p.participantId, p.nickname]));
    const onStage = state.players.filter((player) => player.n > 0).sort((a, b) => a.n - b.n);
    const waiting = state.players.filter((player) => player.n === 0).length;
    const key = JSON.stringify([state.phase, state.level, state.players, [...nicknames]]);
    if (key === hudKey) return;
    hudKey = key;

    levelLabel.hidden = state.level === 0;
    levelLabel.textContent = t('stackles.display.level', { level: state.level });
    chips.replaceChildren(
      ...onStage.map((player) => {
        const chip = doc.createElement('div');
        chip.className = 'stk-chip';
        chip.dataset.online = String(player.on);
        const colors = colorOf(player.n);
        chip.style.setProperty('--stk-face', colors.face);
        chip.style.setProperty('--stk-shade', colors.shade);
        const badge = doc.createElement('b');
        badge.textContent = String(player.n);
        const name = doc.createElement('span');
        name.textContent = nicknames.get(player.id) ?? '';
        chip.append(badge, name);
        return chip;
      }),
    );
    queue.hidden = waiting === 0;
    queue.textContent = t('stackles.display.queue', { count: waiting });

    overlay.hidden = state.phase === 'playing';
    bigJoin.hidden = join === null || state.phase !== 'lobby';
    miniJoin.hidden = join === null || state.phase !== 'playing';
    if (state.phase === 'complete') {
      overlayTitle.textContent = t('stackles.display.completeTitle');
      overlayBody.textContent = t('stackles.display.completeBody');
    } else {
      overlayTitle.textContent = t('stackles.display.waitingTitle');
      overlayBody.textContent = t('stackles.display.waitingBody', { count: onStage.length });
    }
  }

  let frame = 0;
  let cssWidth = 0;
  let cssHeight = 0;

  function fitCanvas(): void {
    const dpr = win?.devicePixelRatio ?? 1;
    cssWidth = Math.max(root.clientWidth, 1);
    cssHeight = Math.max(root.clientHeight, 1);
    const w = Math.round(cssWidth * dpr);
    const h = Math.round(cssHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  }

  function draw(): void {
    readSnapshot();
    fitCanvas();
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = canvas.width / cssWidth;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const sample = buffer.sample(performance.now());
    const level = LEVELS[Math.max((sample?.level ?? 1) - 1, 0) % LEVELS.length] ?? LEVELS[0];
    if (level) drawScene(ctx, sample, level, cssWidth, cssHeight);
  }

  function loop(): void {
    draw();
    frame = (win ?? window).requestAnimationFrame(loop);
  }
  readSnapshot();
  frame = (win ?? window).requestAnimationFrame(loop);
  const unsubscribe = context.subscribe(readSnapshot);

  return () => {
    unsubscribe();
    (win ?? window).cancelAnimationFrame(frame);
    style.remove();
    root.remove();
  };
}
