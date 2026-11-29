// TypeShot big screen (docs/experience-sdk.md §10.1): an arena where each destroyed word rises from its player's ship, the ranking
// and the class statistics. It renders only the public state and the `typeshot.word.destroyed` events; the join QR
// Code is the platform's.
import { createJoinQr, type ExperienceUiContext } from '@vuoo/experience-sdk/client';

import {
  TYPESHOT_EVENTS,
  wordDestroyedPayloadSchema,
  type TypeshotPublicState,
} from '../contracts.js';
import { averageMs } from '../rules/stats.js';
import { GAME_FONT, PALETTE, TILE_HIT, colorOf, drawTile, shipImage, shipUrl } from './ships.js';

type Context = ExperienceUiContext<TypeshotPublicState>;
type Row = TypeshotPublicState['ranking'][number];

/** Ships drawn in the arena and rows in the ranking. */
const ARENA_SHIPS = 16;
const RANKING_ROWS = 10;
/** Seconds a destroyed word stays visible while it rises. */
const FLIGHT_S = 2.6;

const CSS = `
.tsd{position:absolute;inset:0;overflow:hidden;display:grid;grid-template-columns:minmax(0,1fr) clamp(280px,30vw,520px);
  grid-template-rows:minmax(0,1fr);gap:1.2vw;
  padding:1.2vw;background:${PALETTE.snow};color:${PALETTE.text};font-family:${GAME_FONT};font-size:clamp(14px,1.1vw,22px)}
.tsd-arena{position:relative;border-radius:1.2vw;overflow:hidden;background:linear-gradient(${PALETTE.blueLight},#fff)}
.tsd-arena canvas{position:absolute;inset:0;width:100%;height:100%}
.tsd-empty{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1vw;
  font-size:2em;font-weight:900;color:${PALETTE.muted};text-align:center}
.tsd-join{display:flex;flex-direction:column;align-items:center;gap:.6vw;background:#fff;border:2px solid ${PALETTE.border};
  border-bottom-width:4px;border-radius:1.2vw;padding:1.2vw 1.6vw;color:${PALETTE.text}}
.tsd-join svg{width:min(42vh,30vw);height:auto}
.tsd-join b{font-size:1.1em;font-weight:900;color:${PALETTE.blue}}
.tsd-url{font-family:ui-monospace,monospace;font-size:.7em;font-weight:800;word-break:break-all}
.tsd-code{font-family:ui-monospace,monospace;font-size:1.3em;letter-spacing:.25em;font-weight:900}
.tsd-mini{display:grid;grid-template-columns:auto 1fr;gap:.8vw;align-items:center}
.tsd-mini svg{width:7vw;min-width:96px;height:auto}
.tsd-mini[hidden],.tsd-join[hidden]{display:none}
.tsd-empty[hidden]{display:none}
.tsd-side{display:flex;flex-direction:column;gap:1vw;min-height:0;overflow:hidden}
.tsd-card{background:#fff;border:2px solid ${PALETTE.border};border-bottom-width:4px;border-radius:1vw;padding:.9vw 1vw}
.tsd-card h2{margin:0 0 .5vw;font-size:1.05em;font-weight:900;text-transform:uppercase;color:${PALETTE.muted};letter-spacing:.04em}
.tsd-rank{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:.35vw}
.tsd-rank li{display:grid;grid-template-columns:1.6em 1.8em minmax(0,1fr) auto;align-items:center;gap:.5vw;font-weight:800}
.tsd-rank img{width:1.8em;height:1.8em}
.tsd-rank .tsd-off{opacity:.45}
.tsd-nick{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tsd-pts{font-variant-numeric:tabular-nums;font-weight:900}
.tsd-sub{font-size:.75em;color:${PALETTE.muted};font-weight:700}
.tsd-kpis{display:grid;grid-template-columns:1fr 1fr;gap:.6vw}
.tsd-kpi b{display:block;font-size:2em;font-weight:900;font-variant-numeric:tabular-nums}
.tsd-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:.3vw}
.tsd-list li{display:flex;justify-content:space-between;gap:.6vw}
.tsd-bar{height:.45vw;border-radius:99px;background:${PALETTE.blue}}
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

interface Flight {
  participantId: string;
  word: string;
  age: number;
}

export function mountTypeshotDisplay(element: HTMLElement, context: Context): () => void {
  const doc = element.ownerDocument;
  const win = doc.defaultView ?? window;
  const { t } = context;
  const formatNumber = (n: number) => n.toLocaleString(context.locale);

  const style = el(doc, 'style');
  style.textContent = CSS;
  const root = el(doc, 'div', 'tsd');
  root.dataset.testid = 'typeshot-display';

  const arena = el(doc, 'div', 'tsd-arena');
  const canvas = el(doc, 'canvas');
  // Join QR Code (SDK 1.2): large in the empty arena, small on top of the side column once people play.
  const join = context.join ?? null;
  const shortUrl = join ? join.url.replace(/^https?:\/\//, '') : '';
  const qrLabel = join ? t('typeshot.display.joinQrLabel', { url: join.url }) : '';
  const codeText = join
    ? t('typeshot.display.joinCode', {
        code: `${join.publicCode.slice(0, 3)} ${join.publicCode.slice(3)}`,
      })
    : '';
  const empty = el(doc, 'div', 'tsd-empty');
  const bigJoin = el(doc, 'div', 'tsd-join');
  bigJoin.dataset.testid = 'typeshot-join';
  if (join) {
    bigJoin.append(
      el(doc, 'b', '', t('typeshot.display.joinTitle')),
      createJoinQr(doc, join.url, qrLabel),
      el(doc, 'span', 'tsd-url', shortUrl),
      el(doc, 'span', 'tsd-code', codeText),
    );
  } else {
    bigJoin.hidden = true;
  }
  empty.append(bigJoin, el(doc, 'span', '', t('typeshot.display.waitingForPlayers')));
  arena.append(canvas, empty);

  const side = el(doc, 'div', 'tsd-side');
  const miniJoin = el(doc, 'section', 'tsd-card tsd-mini');
  miniJoin.hidden = true;
  if (join) {
    const text = el(doc, 'div');
    text.append(
      el(doc, 'h2', '', t('typeshot.display.joinTitle')),
      el(doc, 'div', 'tsd-url', shortUrl),
      el(doc, 'div', 'tsd-code', codeText),
    );
    miniJoin.append(createJoinQr(doc, join.url, qrLabel), text);
  }
  const rankingCard = el(doc, 'section', 'tsd-card');
  const ranking = el(doc, 'ol', 'tsd-rank');
  ranking.setAttribute('aria-label', t('typeshot.display.rankingTitle'));
  rankingCard.append(el(doc, 'h2', '', t('typeshot.display.rankingTitle')), ranking);

  const kpiCard = el(doc, 'section', 'tsd-card tsd-kpis');
  const playersValue = el(doc, 'b', '', '0');
  const wordsValue = el(doc, 'b', '', '0');
  const kpi = (label: string, value: HTMLElement) => {
    const box = el(doc, 'div', 'tsd-kpi');
    box.append(value, el(doc, 'span', 'tsd-sub', label));
    return box;
  };
  kpiCard.append(
    kpi(t('typeshot.display.players'), playersValue),
    kpi(t('typeshot.display.words'), wordsValue),
  );

  const categoriesCard = el(doc, 'section', 'tsd-card');
  const categories = el(doc, 'ul', 'tsd-list');
  categoriesCard.append(
    el(doc, 'h2', '', t('typeshot.display.statsCategories')),
    categories,
    el(doc, 'p', 'tsd-sub', t('typeshot.display.barNote')),
  );

  const recentCard = el(doc, 'section', 'tsd-card');
  const recent = el(doc, 'ul', 'tsd-list');
  recentCard.append(el(doc, 'h2', '', t('typeshot.display.statsRecent')), recent);

  side.append(miniJoin, rankingCard, kpiCard, categoriesCard, recentCard);
  root.append(arena, side);
  element.append(style, root);

  // --- ranking and statistics ---------------------------------------------------------------------------
  let rows: Row[] = [];
  const pictures = new Map<string, HTMLImageElement>();
  const pictureOf = (row: Row) => {
    const key = `${String(row.s)}|${String(row.c)}`;
    let picture = pictures.get(key);
    if (!picture) {
      picture = shipImage(doc, row.s, colorOf(row.c));
      pictures.set(key, picture);
    }
    return picture;
  };

  const statusLabel = (row: Row) =>
    !row.on
      ? t('typeshot.display.statusLeft')
      : row.st === 'playing'
        ? t('typeshot.display.statusPlaying')
        : row.st === 'over'
          ? t('typeshot.display.statusFinished')
          : t('typeshot.display.statusJoined');

  function render() {
    const state = context.getSnapshot().publicState;
    rows = state?.ranking ?? [];
    empty.hidden = rows.length > 0;
    miniJoin.hidden = join === null || rows.length === 0;
    playersValue.textContent = formatNumber(rows.filter((row) => row.on).length);
    wordsValue.textContent = formatNumber(state?.stats.kills ?? 0);

    ranking.replaceChildren(
      ...rows.slice(0, RANKING_ROWS).map((row, index) => {
        const item = el(doc, 'li');
        if (!row.on) item.className = 'tsd-off';
        const ship = el(doc, 'img');
        ship.src = shipUrl(row.s, colorOf(row.c));
        ship.alt = '';
        const name = el(doc, 'div', 'tsd-nick');
        name.append(
          el(doc, 'div', 'tsd-nick', row.nick),
          el(doc, 'div', 'tsd-sub', statusLabel(row)),
        );
        item.append(
          el(doc, 'span', 'tsd-sub', String(index + 1)),
          ship,
          name,
          el(
            doc,
            'span',
            'tsd-pts',
            t('typeshot.display.points', {
              // The round's best once finished, the live score while playing.
              score: formatNumber(Math.max(row.score, row.best)),
            }),
          ),
        );
        return item;
      }),
    );

    const ranked = Object.entries(state?.stats.categories ?? {})
      .map(([category, entry]) => ({ category, n: entry.n, ms: averageMs(entry) }))
      .sort((a, b) => b.n - a.n || a.ms - b.ms)
      .slice(0, 5);
    const slowest = Math.max(1, ...ranked.map((entry) => entry.ms));
    categories.replaceChildren(
      ...(ranked.length === 0
        ? [el(doc, 'li', 'tsd-sub', t('typeshot.display.empty'))]
        : ranked.map((entry) => {
            const item = el(doc, 'li');
            item.style.flexDirection = 'column';
            const label = t(`typeshot.categories.${entry.category}`);
            const line = el(doc, 'div');
            line.style.display = 'flex';
            line.style.justifyContent = 'space-between';
            line.append(
              el(doc, 'span', 'tsd-nick', label),
              el(doc, 'span', 'tsd-pts', formatNumber(entry.n)),
            );
            const barEl = el(doc, 'div', 'tsd-bar');
            barEl.style.width = `${String(Math.max(6, (entry.ms / slowest) * 100))}%`;
            item.append(line, barEl);
            return item;
          })),
    );

    const last = state?.stats.recent ?? [];
    recent.replaceChildren(
      ...(last.length === 0
        ? [el(doc, 'li', 'tsd-sub', t('typeshot.display.empty'))]
        : last.map((entry) => {
            const item = el(doc, 'li');
            item.append(
              el(doc, 'span', 'tsd-pts', entry.word),
              el(
                doc,
                'span',
                'tsd-sub',
                t('typeshot.display.recentEntry', { nick: entry.nick, ms: entry.ms }),
              ),
            );
            return item;
          })),
    );
  }

  // --- arena --------------------------------------------------------------------------------------------
  const flights: Flight[] = [];
  const offEvent = context.onEvent((event) => {
    if (event.type !== TYPESHOT_EVENTS.wordDestroyed) return;
    const payload = wordDestroyedPayloadSchema.safeParse(event.payload);
    if (!payload.success) return;
    flights.push({ participantId: payload.data.participantId, word: payload.data.word, age: 0 });
    if (flights.length > 60) flights.shift();
  });

  const ctx = canvas.getContext('2d');
  let width = 0;
  let height = 0;
  function resize() {
    const dpr = Math.min(win.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    width = rect.width;
    height = rect.height;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize);
  observer?.observe(canvas);
  resize();

  function draw(dt: number) {
    if (!ctx || !width) return;
    ctx.clearRect(0, 0, width, height);
    const ships = rows.filter((row) => row.on).slice(0, ARENA_SHIPS);
    const slot = width / Math.max(1, ships.length);
    const shipSize = Math.min(slot * 0.6, height * 0.12);
    const baseY = height - shipSize * 0.9;
    const columns = new Map<string, number>();
    ships.forEach((row, index) => {
      const x = slot * (index + 0.5);
      columns.set(row.id, x);
      const picture = pictureOf(row);
      if (picture.complete && picture.naturalWidth) {
        ctx.drawImage(picture, x - shipSize / 2, baseY - shipSize / 2, shipSize, shipSize);
      }
      ctx.fillStyle = PALETTE.text;
      ctx.font = `800 ${String(Math.max(12, shipSize * 0.22))}px ${GAME_FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(row.nick, x, baseY + shipSize * 0.5, slot * 0.95);
    });

    const fontSize = Math.max(16, height * 0.035);
    ctx.font = `800 ${String(fontSize)}px ${GAME_FONT}`;
    ctx.textBaseline = 'middle';
    for (let i = flights.length - 1; i >= 0; i--) {
      const flight = flights[i];
      if (!flight) continue;
      flight.age += dt;
      if (flight.age >= FLIGHT_S) {
        flights.splice(i, 1);
        continue;
      }
      const x = columns.get(flight.participantId);
      if (x === undefined) continue;
      const progress = flight.age / FLIGHT_S;
      const y = baseY - shipSize * 0.6 - progress * height * 0.7;
      ctx.globalAlpha = 1 - progress * progress;
      const textWidth = ctx.measureText(flight.word).width;
      const h = fontSize * 1.5;
      drawTile(
        ctx,
        x - textWidth / 2 - fontSize * 0.4,
        y - h / 2,
        textWidth + fontSize * 0.8,
        h,
        TILE_HIT,
        2,
      );
      ctx.fillStyle = PALETTE.greenDark;
      ctx.textAlign = 'center';
      ctx.fillText(flight.word, x, y);
    }
    ctx.globalAlpha = 1;
  }

  let frame = 0;
  let last = 0;
  const loop = (now: number) => {
    frame = win.requestAnimationFrame(loop);
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
    last = now;
    draw(dt);
  };
  if (typeof win.requestAnimationFrame === 'function') frame = win.requestAnimationFrame(loop);

  const unsubscribe = context.subscribe(render);
  render();

  return () => {
    unsubscribe();
    offEvent();
    win.cancelAnimationFrame(frame);
    observer?.disconnect();
    style.remove();
    root.remove();
  };
}
