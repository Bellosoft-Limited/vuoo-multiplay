// TypeShot phone screen (docs/experience-sdk.md §10.1, ADR-0008): player mode for a participant (canvas with the falling words, HUD,
// on-screen keyboard, end screen) and host mode for the room owner ("New round"). Plain DOM and canvas. The phone
// renders the same deterministic simulation as the server and sends only keystrokes; scores come from the server.
import type { ExperienceUiContext } from '@vuoo/experience-sdk/client';

import { repertoireFor } from '../content/repertoires.js';
import { compose, keyboardFor } from '../content/keyboards.js';
import {
  TYPESHOT_COMMANDS,
  type TypeshotPrivateState,
  type TypeshotPublicState,
} from '../contracts.js';
import { SHIP, SPAWN_Y, WORLD_W, WORLD_H } from '../rules/schedule.js';
import {
  advance,
  distanceAt,
  phaseAt,
  summaryOf,
  type SimulationFact,
} from '../rules/simulation.js';
import {
  configurationOf,
  roundTime,
  screenFor,
  syncRound,
  takeBatch,
  typeKey,
  wordsDone,
  type LocalRound,
} from './controller-model.js';
import {
  GAME_FONT,
  PALETTE,
  TILE,
  TILE_HIT,
  TILE_TARGET,
  colorOf,
  drawTile,
  shipImage,
  shipUrl,
} from './ships.js';

type Context = ExperienceUiContext<TypeshotPublicState, TypeshotPrivateState>;

/** How often queued keys go to the server. */
const FLUSH_MS = 80;

const CSS = `
.ts-root{position:fixed;inset:0;display:flex;flex-direction:column;background:#fff;color:${PALETTE.text};
  font-family:${GAME_FONT};user-select:none;-webkit-user-select:none;padding-top:env(safe-area-inset-top)}
.ts-head{display:flex;flex-direction:column;gap:.8dvh;border-bottom:2px solid ${PALETTE.border};padding:1dvh 12px}
.ts-row{display:flex;align-items:center;gap:12px}
.ts-ship{width:clamp(26px,4dvh,36px);height:clamp(26px,4dvh,36px);flex-shrink:0}
.ts-bar{flex:1;height:clamp(14px,2dvh,18px);border-radius:999px;background:${PALETTE.border}}
.ts-fill{height:100%;border-radius:999px;background:${PALETTE.green};transition:width .3s}
.ts-combo{font-weight:900;color:${PALETTE.orange};font-variant-numeric:tabular-nums;font-size:clamp(16px,2.6dvh,20px)}
.ts-meta{display:flex;justify-content:space-between;align-items:baseline;font-weight:700;color:${PALETTE.muted};font-size:clamp(12px,1.8dvh,14px)}
.ts-score{font-size:clamp(18px,3dvh,24px);font-weight:900;color:${PALETTE.text};font-variant-numeric:tabular-nums}
.ts-stage{position:relative;flex:1;min-height:0}
.ts-canvas{position:absolute;inset:0;width:100%;height:100%}
.ts-over{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:20px;
  background:#fff;padding:0 24px;text-align:center}
.ts-over[hidden],.ts-screen[hidden],.ts-host[hidden],.ts-notice[hidden],.ts-confirm[hidden]{display:none}
.ts-big{font-size:clamp(26px,4.4dvh,36px);font-weight:900}
.ts-stats{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;width:100%;max-width:360px}
.ts-stat{border-radius:16px;border:2px solid;overflow:hidden}
.ts-stat>div:first-child{padding:4px 0;font-size:12px;font-weight:900;color:#fff;text-transform:uppercase}
.ts-stat>div:last-child{background:#fff;border-radius:12px 12px 0 0;padding:8px 0;font-size:clamp(18px,3dvh,24px);font-weight:900}
.ts-btn{width:100%;max-width:360px;border:2px solid;border-bottom-width:4px;border-radius:16px;padding:12px;font:inherit;
  font-size:18px;font-weight:800;color:#fff;cursor:pointer}
.ts-btn:active{transform:translateY(2px);border-bottom-width:2px}
.ts-go{background:${PALETTE.green};border-color:${PALETTE.greenDark}}
.ts-blue{background:${PALETTE.blue};border-color:${PALETTE.blueDark}}
.ts-plain{background:#fff;color:${PALETTE.text};border-color:${PALETTE.border}}
.ts-screen{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;
  padding:0 24px;text-align:center;background:#fff}
.ts-title{font-size:clamp(38px,7vh,64px);font-weight:900;color:${PALETTE.blue};letter-spacing:-.02em;line-height:1}
.ts-muted{color:${PALETTE.muted};font-weight:600}
.ts-kb{display:flex;flex-direction:column;gap:1dvh;border-top:2px solid ${PALETTE.border};background:${PALETTE.snow};
  padding:1.2dvh 4px max(1.2dvh,env(safe-area-inset-bottom));touch-action:none}
.ts-kb-row{display:flex;gap:1vw}
.ts-key{height:min(7.2dvh,56px);display:flex;align-items:center;justify-content:center;border:2px solid ${PALETTE.border};
  border-bottom-width:4px;border-radius:12px;background:#fff;color:${PALETTE.text};font:inherit;font-weight:800;
  font-size:clamp(17px,3dvh,24px);text-transform:uppercase;padding:0}
.ts-key[data-pressed]{transform:translateY(2px);border-bottom-width:2px}
.ts-key.ts-dead{background:${PALETTE.blueLight};color:${PALETTE.blueDark};text-transform:none}
.ts-key.ts-dead[aria-pressed=true]{background:${PALETTE.blue};border-color:${PALETTE.blue};border-bottom-color:${PALETTE.blueDark};color:#fff}
.ts-notice{position:absolute;left:16px;right:16px;top:12px;z-index:2;border:2px solid ${PALETTE.blue};border-bottom-width:4px;
  border-radius:16px;background:${PALETTE.blueLight};color:${PALETTE.blueDark};padding:8px 12px;text-align:center;font-weight:800;font-size:14px}
.ts-host{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 12px;
  border-bottom:2px solid ${PALETTE.border};background:${PALETTE.snow};font-weight:800}
.ts-host .ts-btn{width:auto;padding:6px 14px;font-size:15px}
.ts-confirm{position:absolute;inset:0;z-index:3;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.35);padding:24px}
.ts-dialog{background:#fff;border-radius:20px;padding:20px;max-width:360px;display:flex;flex-direction:column;gap:12px;text-align:center}
.ts-rotate{display:none}
@media (orientation:landscape) and (max-height:520px){.ts-rotate{display:flex;position:absolute;inset:0;z-index:4;
  background:#fff;align-items:center;justify-content:center;font-size:18px;font-weight:800;text-align:center}}
`;

function el<K extends keyof HTMLElementTagNameMap>(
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

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  color: string;
}

export function mountTypeshotController(element: HTMLElement, context: Context): () => void {
  const doc = element.ownerDocument;
  const win = doc.defaultView ?? window;
  const { t, viewer } = context;
  const isPlayer = viewer.participantId !== null;
  const layout = keyboardFor(context.locale);
  const repertoire = repertoireFor(context.locale);
  const formatNumber = (n: number) => n.toLocaleString(context.locale);

  const style = el(doc, 'style');
  style.textContent = CSS;
  const root = el(doc, 'div', 'ts-root');
  root.dataset.testid = 'typeshot-controller';

  // Host bar (ADR-0008): the round number and "New round", for the owner whether or not they play.
  const hostBar = el(doc, 'div', 'ts-host');
  hostBar.hidden = !viewer.isHost;
  const hostInfo = el(doc, 'span');
  const newRound = el(doc, 'button', 'ts-btn ts-blue', t('typeshot.admin.newRound'));
  newRound.type = 'button';
  hostBar.append(hostInfo, newRound);

  // Player header: ship, progress, combo, nickname and score.
  const head = el(doc, 'div', 'ts-head');
  const headRow = el(doc, 'div', 'ts-row');
  const ship = el(doc, 'img', 'ts-ship');
  ship.alt = '';
  const bar = el(doc, 'div', 'ts-bar');
  const fill = el(doc, 'div', 'ts-fill');
  bar.append(fill);
  const combo = el(doc, 'span', 'ts-combo');
  combo.title = t('typeshot.controller.combo');
  headRow.append(ship, bar, combo);
  const meta = el(doc, 'div', 'ts-meta');
  const nick = el(doc, 'span', '', context.me?.nickname ?? '');
  const scoreBox = el(doc, 'span');
  const score = el(doc, 'span', 'ts-score', '0');
  scoreBox.append(score);
  meta.append(nick, scoreBox);
  head.append(headRow, meta);

  const stage = el(doc, 'div', 'ts-stage');
  const canvas = el(doc, 'canvas', 'ts-canvas');
  canvas.dataset.testid = 'typeshot-canvas';
  const notice = el(doc, 'div', 'ts-notice');
  notice.hidden = true;

  // Before a round: the title, "Play" and the rule in one line.
  const idle = el(doc, 'div', 'ts-screen');
  const start = el(doc, 'button', 'ts-btn ts-blue', t('typeshot.controller.start'));
  start.type = 'button';
  idle.append(
    el(doc, 'div', 'ts-title', t('typeshot.catalog.title')),
    el(doc, 'p', 'ts-muted', t('typeshot.catalog.description')),
    start,
  );

  // After a round: the server's numbers and "Play again".
  const over = el(doc, 'div', 'ts-over');
  over.hidden = true;
  const overTitle = el(doc, 'div', 'ts-big', t('typeshot.controller.finished'));
  overTitle.style.color = PALETTE.yellow;
  const stats = el(doc, 'div', 'ts-stats');
  const statValue = (label: string, color: string) => {
    const box = el(doc, 'div', 'ts-stat');
    box.style.borderColor = color;
    box.style.background = color;
    const value = el(doc, 'div');
    box.append(el(doc, 'div', '', label), value);
    stats.append(box);
    return value;
  };
  const overPoints = statValue(t('typeshot.controller.points'), PALETTE.yellow);
  const overWords = statValue(t('typeshot.controller.words'), PALETTE.green);
  const overAccuracy = statValue(t('typeshot.controller.accuracy'), PALETTE.blue);
  const overBest = el(doc, 'div', 'ts-muted');
  const again = el(doc, 'button', 'ts-btn ts-go', t('typeshot.controller.playAgain'));
  again.type = 'button';
  over.append(overTitle, stats, overBest, again);

  // Platform states: waiting for the host to start, paused, ended.
  const waiting = el(doc, 'div', 'ts-screen');
  const waitingTitle = el(doc, 'div', 'ts-big');
  const waitingBody = el(doc, 'p', 'ts-muted');
  waiting.append(waitingTitle, waitingBody);

  stage.append(canvas, idle, over, waiting, notice);

  // On-screen keyboard: no autocorrect, same layout on every phone; answers on pointerdown.
  const keyboard = el(doc, 'div', 'ts-kb');
  let dead: string | null = null;
  const deadButtons: HTMLButtonElement[] = [];
  const letterButtons: { button: HTMLButtonElement; value: string }[] = [];
  const share = 100 / Math.max(...layout.rows.map((row) => row.keys.length));
  for (const row of layout.rows) {
    const rowEl = el(doc, 'div', 'ts-kb-row');
    rowEl.style.paddingLeft = `${String(row.indent * share)}%`;
    for (const key of row.keys) {
      const button = el(
        doc,
        'button',
        key.kind === 'dead' ? 'ts-key ts-dead' : 'ts-key',
        key.value,
      );
      button.type = 'button';
      button.tabIndex = -1;
      button.style.width = `calc(${String(share)}% - 1vw)`;
      button.dataset.key = key.value;
      if (key.kind === 'dead') {
        button.setAttribute('aria-pressed', 'false');
        deadButtons.push(button);
      } else {
        letterButtons.push({ button, value: key.value });
      }
      button.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        button.dataset.pressed = '';
        win.setTimeout(() => {
          delete button.dataset.pressed;
        }, 110);
        if (key.kind === 'dead') {
          dead = dead === key.value ? null : key.value;
        } else {
          press(compose(layout, dead, key.value));
          dead = null;
        }
        renderDeadKeys();
      });
      button.addEventListener('contextmenu', (event) => {
        event.preventDefault();
      });
      rowEl.append(button);
    }
    keyboard.append(rowEl);
  }
  function renderDeadKeys() {
    for (const button of deadButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.key === dead));
    }
    for (const { button, value } of letterButtons) {
      button.textContent = dead === null ? value : compose(layout, dead, value);
    }
  }

  const confirm = el(doc, 'div', 'ts-confirm');
  confirm.hidden = true;
  const dialog = el(doc, 'div', 'ts-dialog');
  dialog.setAttribute('role', 'dialog');
  const confirmYes = el(doc, 'button', 'ts-btn ts-blue', t('typeshot.admin.confirm'));
  const confirmNo = el(doc, 'button', 'ts-btn ts-plain', t('typeshot.admin.cancel'));
  confirmYes.type = 'button';
  confirmNo.type = 'button';
  dialog.append(
    el(doc, 'div', 'ts-big', t('typeshot.admin.confirmTitle')),
    el(doc, 'p', 'ts-muted', t('typeshot.admin.confirmBody')),
    confirmYes,
    confirmNo,
  );
  confirm.append(dialog);

  const rotate = el(doc, 'div', 'ts-rotate', t('typeshot.controller.rotatePhone'));

  root.append(hostBar);
  if (isPlayer) root.append(head, stage, keyboard);
  else root.append(waiting);
  root.append(confirm, rotate);
  element.append(style, root);

  // The phone screen does not scroll or zoom while mounted.
  const page = doc.documentElement;
  const previous = [page.style.overflow, page.style.overscrollBehavior] as const;
  page.style.overflow = 'hidden';
  page.style.overscrollBehavior = 'none';

  // --- state -----------------------------------------------------------------------------------------
  const configuration = () => configurationOf(context.configuration);
  let round: LocalRound | null = null;
  let startedHereAt: number | null = null;
  let sending = false;
  let noticeTimer: number | undefined;
  let hurt = 0;
  const particles: Particle[] = [];
  let shipLook = { c: 0, s: 0 };
  let shipPicture: HTMLImageElement | null = null;

  function showNotice(text: string) {
    notice.textContent = text;
    notice.hidden = false;
    win.clearTimeout(noticeTimer);
    noticeTimer = win.setTimeout(() => {
      notice.hidden = true;
    }, 3500);
  }

  function vibrate(pattern: number | number[]) {
    try {
      win.navigator.vibrate(pattern);
    } catch {
      // No vibration (iOS): fine.
    }
  }

  function onFacts(facts: readonly SimulationFact[]) {
    if (!round) return;
    for (const fact of facts) {
      if (fact.kind === 'miss') vibrate(20);
      if (fact.kind === 'escaped') {
        hurt = 1;
        vibrate([70, 40, 70]);
      }
      if (fact.kind === 'destroyed') {
        const position = wordPosition(fact.index, fact.at);
        for (let i = 0; i < 14; i++) {
          const angle = (Math.PI * 2 * i) / 14;
          particles.push({
            x: position.x,
            y: position.y,
            vx: Math.cos(angle) * 18,
            vy: Math.sin(angle) * 18,
            life: 0.5,
            color: PALETTE.green,
          });
        }
      }
    }
  }

  function press(letter: string) {
    if (!round || !repertoire) return;
    onFacts(typeKey(round, letter, win.performance.now()));
  }

  // Physical keyboards work too; a computer ABNT2 already delivers the accented letter, and "Dead" is ignored.
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.key.length !== 1) return;
    event.preventDefault();
    press(event.key);
  };
  if (isPlayer) win.addEventListener('keydown', onKeyDown);

  async function flush() {
    if (sending || !round || round.pending.length === 0) return;
    const keys = takeBatch(round);
    sending = true;
    try {
      await context.sendCommand(TYPESHOT_COMMANDS.keysTyped, { keys });
    } finally {
      sending = false;
    }
  }
  const flushTimer = win.setInterval(() => void flush(), FLUSH_MS);

  async function startRound() {
    startedHereAt = win.performance.now();
    start.disabled = true;
    again.disabled = true;
    await context.sendCommand(TYPESHOT_COMMANDS.gameStart, {});
    start.disabled = false;
    again.disabled = false;
  }
  start.addEventListener('click', () => void startRound());
  again.addEventListener('click', () => void startRound());

  newRound.addEventListener('click', () => {
    confirm.hidden = false;
  });
  confirmNo.addEventListener('click', () => {
    confirm.hidden = true;
  });
  confirmYes.addEventListener('click', () => {
    confirm.hidden = true;
    void context.sendCommand(TYPESHOT_COMMANDS.roundReset, {});
  });

  // --- render from the snapshot ---------------------------------------------------------------------
  let lastRoundNumber: number | null = null;

  function render() {
    const snapshot = context.getSnapshot();
    const screen = screenFor(snapshot.instanceStatus);
    const publicState = snapshot.publicState;
    const privateState = snapshot.privateState;

    hostInfo.textContent = t('typeshot.admin.round', { number: publicState?.roundNumber ?? 1 });

    if (
      lastRoundNumber !== null &&
      publicState &&
      publicState.roundNumber !== lastRoundNumber &&
      isPlayer
    ) {
      showNotice(t('typeshot.admin.round', { number: publicState.roundNumber }));
    }
    lastRoundNumber = publicState?.roundNumber ?? lastRoundNumber;

    waiting.hidden = screen === 'playing' && isPlayer;
    if (screen === 'paused') {
      waitingTitle.textContent = t('typeshot.controller.paused');
      waitingBody.textContent = '';
    } else if (screen === 'ended') {
      waitingTitle.textContent = t('typeshot.controller.ended');
      waitingBody.textContent = '';
    } else if (screen === 'waiting') {
      waitingTitle.textContent = t('typeshot.controller.waitingTitle');
      waitingBody.textContent = t('typeshot.controller.waitingBody');
    } else {
      // Host without a seat while the game runs: the room numbers.
      const online = publicState?.ranking.filter((row) => row.on).length ?? 0;
      waitingTitle.textContent = t('typeshot.admin.playersOnlineValue', { count: online });
      waitingBody.textContent = t('typeshot.admin.wordsDestroyedValue', {
        count: publicState?.stats.kills ?? 0,
      });
    }
    if (!isPlayer) return;

    if (privateState) {
      if (
        privateState.look.c !== shipLook.c ||
        privateState.look.s !== shipLook.s ||
        !shipPicture
      ) {
        shipLook = privateState.look;
        const color = colorOf(shipLook.c);
        ship.src = shipUrl(shipLook.s, color);
        shipPicture = shipImage(doc, shipLook.s, color);
      }
      if (repertoire) {
        const now = win.performance.now();
        const synced = syncRound({
          current: round,
          privateState,
          configuration: configuration(),
          repertoire,
          nowLocal: now,
          nowEpoch: Date.now(),
          startedHere: startedHereAt !== null && now - startedHereAt < 5000,
        });
        if (synced.round?.seed !== round?.seed) startedHereAt = null;
        if (synced.resynced) showNotice(t('typeshot.controller.outOfSync'));
        round = synced.round;
      }
    }

    const best = privateState?.best?.score ?? 0;
    overBest.textContent = t('typeshot.controller.best', { score: formatNumber(best) });
    renderHud();
  }

  function renderHud() {
    const total = configuration().wordsPerGame;
    const now = win.performance.now();
    const at = round ? roundTime(round, now) : 0;
    const phase = round ? phaseAt(round.state, at) : null;
    idle.hidden = round !== null;
    over.hidden = phase !== 'over';
    if (round && phase === 'over') {
      // The server's numbers once it has them; the local replay until then (they agree).
      const server = context.getSnapshot().privateState;
      const summary = server?.round?.finished && server.last ? server.last : summaryOf(round.state);
      overPoints.textContent = formatNumber(summary.score);
      overWords.textContent = t('typeshot.controller.wordsCount', {
        done: summary.words,
        total,
      });
      overAccuracy.textContent = t('typeshot.controller.accuracyValue', {
        value: summary.accuracy,
      });
    }
    const done = round ? wordsDone(round.state) : 0;
    fill.style.width = `${String(Math.max(4, (done / total) * 100))}%`;
    bar.setAttribute('aria-label', t('typeshot.controller.wordsCount', { done, total }));
    const comboValue = round ? 1 + Math.floor(round.state.combo / 12) : 1;
    combo.textContent = t('typeshot.controller.multiplier', { value: Math.min(5, comboValue) });
    score.textContent = formatNumber(round?.state.score ?? 0);
    for (const { button } of letterButtons) button.disabled = phase !== 'playing';
  }

  // --- canvas -----------------------------------------------------------------------------------------
  const ctx = canvas.getContext('2d');
  let width = 0;
  let height = 0;
  let scale = 1;
  let offsetX = 0;
  let offsetY = 0;
  function resize() {
    const dpr = Math.min(win.devicePixelRatio || 1, 3);
    const rect = canvas.getBoundingClientRect();
    width = rect.width;
    height = rect.height;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    // The world is 100 × 150 units: fit it, centred, with the ship at the bottom.
    scale = Math.min(width / WORLD_W, height / WORLD_H) || 1;
    offsetX = (width - WORLD_W * scale) / 2;
    offsetY = height - WORLD_H * scale;
  }
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize);
  observer?.observe(canvas);
  resize();

  function wordPosition(index: number, at: number) {
    if (!round) return { x: SHIP.x, y: SHIP.y };
    const word = round.state.words[index];
    const scheduled = round.schedule.words[index];
    if (!word || !scheduled) return { x: SHIP.x, y: SHIP.y };
    const ratio = Math.max(0, distanceAt(word, scheduled, at) / scheduled.distance);
    return {
      x: SHIP.x + (scheduled.x - SHIP.x) * ratio,
      y: SHIP.y + (SPAWN_Y - SHIP.y) * ratio,
    };
  }

  function draw(dt: number) {
    if (!ctx || !width) return;
    const sky = ctx.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0, PALETTE.blueLight);
    sky.addColorStop(1, PALETTE.white);
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);
    if (!round) return;

    const at = roundTime(round, win.performance.now());
    onFacts(advance(round.state, at));
    const phase = phaseAt(round.state, at);

    ctx.save();
    ctx.translate(offsetX, offsetY);
    ctx.scale(scale, scale);
    const size = 4.6;
    ctx.font = `800 ${String(size)}px ${GAME_FONT}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const order = round.state.words
      .filter((word) => word.status === 'active')
      .sort(
        (a, b) =>
          Number(a.index === round?.state.targetIndex) -
          Number(b.index === round?.state.targetIndex),
      );
    for (const word of order) {
      const scheduled = round.schedule.words[word.index];
      if (!scheduled) continue;
      const { x, y } = wordPosition(word.index, at);
      const letters = Array.from(scheduled.word);
      const doneText = letters.slice(0, word.hits).join('');
      const rest = letters.slice(word.hits).join('');
      const wDone = ctx.measureText(doneText).width;
      const total = wDone + ctx.measureText(rest).width;
      const padX = 2;
      const h = size * 1.55;
      const tx = Math.min(Math.max(x - total / 2, padX + 1), WORLD_W - total - padX - 1);
      const isTarget = word.index === round.state.targetIndex;
      const flash = word.lastKeyAt !== null && at - word.lastKeyAt < 120;
      drawTile(
        ctx,
        tx - padX,
        y - h / 2,
        total + padX * 2,
        h,
        flash ? TILE_HIT : isTarget ? TILE_TARGET : TILE,
        0.45,
      );
      ctx.fillStyle = PALETTE.green;
      ctx.fillText(doneText, tx, y + 0.2);
      ctx.fillStyle = PALETTE.text;
      ctx.fillText(rest, tx + wDone, y + 0.2);
    }

    for (let i = particles.length - 1; i >= 0; i--) {
      const particle = particles[i];
      if (!particle) continue;
      particle.life -= dt;
      if (particle.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      ctx.globalAlpha = Math.min(1, particle.life * 2);
      ctx.fillStyle = particle.color;
      ctx.beginPath();
      ctx.arc(particle.x, particle.y, 0.7, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    if (phase !== 'over' && shipPicture?.complete && shipPicture.naturalWidth) {
      ctx.drawImage(shipPicture, SHIP.x - 5.5, SHIP.y - 5.5, 11, 11);
    }
    if (phase === 'countdown') {
      ctx.textAlign = 'center';
      ctx.fillStyle = PALETTE.text;
      ctx.font = `900 8px ${GAME_FONT}`;
      ctx.fillText(
        t('typeshot.controller.wordsCount', {
          done: configuration().wordsPerGame,
          total: configuration().wordsPerGame,
        }),
        WORLD_W / 2,
        WORLD_H * 0.42,
      );
      ctx.font = `700 4px ${GAME_FONT}`;
      ctx.fillStyle = PALETTE.muted;
      ctx.fillText(t('typeshot.controller.countdown'), WORLD_W / 2, WORLD_H * 0.42 + 8);
    }
    ctx.restore();

    if (hurt > 0) {
      ctx.fillStyle = `rgba(255,75,75,${String(hurt * 0.45)})`;
      ctx.fillRect(0, 0, width, height);
      hurt = Math.max(0, hurt - dt * 2.5);
    }
  }

  let frame = 0;
  let last = 0;
  const loop = (now: number) => {
    frame = win.requestAnimationFrame(loop);
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0;
    last = now;
    draw(dt);
    renderHud();
  };
  if (isPlayer && typeof win.requestAnimationFrame === 'function') {
    frame = win.requestAnimationFrame(loop);
  }

  const unsubscribe = context.subscribe(render);
  render();

  return () => {
    unsubscribe();
    win.cancelAnimationFrame(frame);
    win.clearInterval(flushTimer);
    win.clearTimeout(noticeTimer);
    observer?.disconnect();
    win.removeEventListener('keydown', onKeyDown);
    page.style.overflow = previous[0];
    page.style.overscrollBehavior = previous[1];
    style.remove();
    root.remove();
  };
}
