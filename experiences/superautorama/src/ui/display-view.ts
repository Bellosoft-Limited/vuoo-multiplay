// Super Autorama Display (GDD §7): the canvas with the track and the cars, and a DOM HUD on top (standings tower, lap
// counter, lobby with lanes and waiting list beside cup standings and best laps, results, cup podium, join QR Code).
// The track is scaled and moved so that no asphalt is under the HUD cards of a race. It draws only what the server
// published, interpolated ~60 ms in the past, and decides nothing. The track comes from the configuration through the
// same `rules/` code as the server (in a cup, the track of the round in the state). Every text goes through `t()`.
// It is also the only screen with sound: effects from the events and the lights, the motors from the drawn cars, and
// music by phase, with a button to turn it on (browsers wait for a click) and off.
import { createJoinQr, type ExperienceUiContext } from '@vuoo/experience-sdk/client';
import { formatNumber } from '@vuoo/i18n';

import { TICKS_PER_SECOND, WIRE_SCALE, type SuperautoramaPublicState } from '../contracts.js';
import { buildTrack } from '../rules/track.js';
import { resolveRoomTracks, type RoomTrack } from '../rules/tracks/index.js';
import { createCanvas2dRenderer } from './canvas2d-renderer.js';
import { laneColor } from './colors.js';
import { configurationOf } from './configuration.js';
import { createDisplayModel, isPublicState } from './display-model.js';
import { el, formatRaceTime, type Translate } from './dom.js';
import { POWER_UP_ICONS, SOUND_ICONS } from './icons.js';
import type { Renderer } from './renderer.js';
import { createWebAudioSoundBoard, type SoundBoard } from './sound-board.js';
import { createSoundDirector, engineVoices, musicFor } from './sound-cues.js';
import {
  buildScene,
  buildStaticScene,
  CAR_LENGTH,
  COLORS,
  countdownLights,
  type SceneCar,
  type StaticScene,
  type ViewRect,
} from './scene.js';
import { fitTrackView, type ScreenRect } from './track-view.js';

/** How long the big screen names the car that just went out of an elimination race (GDD §15). */
const OUT_BANNER_TICKS = 2.5 * TICKS_PER_SECOND;

const CSS = `
.sa-display { position: absolute; inset: 0; overflow: hidden; background: rgb(96,121,44); color: #1d2024;
  font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; font-weight: 700; }
.sa-display .sa-canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.sa-display [hidden] { display: none !important; }
.sa-card { background: rgba(255,255,255,0.94); border-radius: 18px; box-shadow: 0 5px 0 rgba(0,0,0,0.22); }
.sa-phase { position: absolute; top: 2vh; left: 50%; transform: translateX(-50%); padding: 0.6vh 2.2vh;
  font-size: clamp(16px, 3.4vh, 38px); font-weight: 800; white-space: nowrap; }
.sa-tower { position: absolute; left: 1.6vh; top: 1.6vh; margin: 0; padding: 0.8vh; list-style: none;
  display: flex; flex-direction: column; gap: 0.6vh; min-width: 30vh; }
.sa-row { display: grid; grid-template-columns: 3.4vh 2.6vh 1fr minmax(6em, auto) 3vh; align-items: center; gap: 1vh;
  padding: 0.5vh 1vh; border-radius: 10px; font-size: clamp(12px, 2.2vh, 24px); }
.sa-row[data-status='off'] { background: #ffe1d6; }
.sa-row[data-status='dnf'], .sa-row[data-status='out'] { opacity: 0.55; }
.sa-pos { text-align: center; font-weight: 900; }
.sa-swatch { display: inline-block; width: 2.4vh; height: 2.4vh; border-radius: 6px; background: var(--sa-car);
  box-shadow: inset 0 0 0 2px rgba(0,0,0,0.25); flex: none; }
.sa-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 22vh; }
.sa-tag { color: #555b63; font-size: 0.85em; white-space: nowrap; }
/* A tag column wide enough for every status, so the tower keeps its width through a race and the track stays put. */
.sa-row .sa-tag { text-align: end; }
.sa-held { text-align: center; font-size: 1.1em; line-height: 1; }
.sa-row[data-status='off'] .sa-tag { color: #b3261e; }
.sa-hud-lights { position: absolute; left: 50%; top: 9vh; transform: translateX(-50%); display: flex;
  gap: 2vh; padding: 1.4vh 2.2vh; border-radius: 3vh; background: rgb(28,30,34); }
.sa-hud-lights i { width: 7vh; height: 7vh; border-radius: 50%; background: rgb(70,24,24); }
.sa-hud-lights i[data-on='red'] { background: rgb(235,40,40); }
.sa-hud-lights i[data-on='green'] { background: rgb(60,220,90); }
.sa-banner { position: absolute; left: 50%; top: 44%; transform: translate(-50%, -50%); padding: 1vh 4vh;
  font-size: clamp(28px, 9vh, 110px); font-weight: 900; color: #fff; background: rgba(20,22,26,0.82);
  border-radius: 24px; }
.sa-banner[data-kind='out'] { font-size: clamp(24px, 7vh, 80px); }
.sa-banner[data-kind='grace'] { top: auto; bottom: 3vh; transform: translateX(-50%); font-size: clamp(16px, 3.6vh, 40px); }
.sa-lobby { position: absolute; inset: 0; display: flex; justify-content: space-between; align-items: stretch;
  gap: 2vh; padding: 9vh 2.4vh 2.4vh; pointer-events: none; }
/* Two columns, so a cup lobby (lanes, waiting list, cup standings, best laps) fits the height of the screen. */
.sa-side { display: flex; align-items: flex-start; gap: 1.6vh; min-height: 0; }
.sa-col { display: flex; flex-direction: column; gap: 1.6vh; width: min(42vh, 24vw); }
/* In a cup the round card sits under the phase: the columns start below it. */
.sa-display[data-cup='true'] .sa-lobby { padding-top: 14vh; }
.sa-side section { padding: 1.4vh 1.8vh; }
.sa-side h2 { margin: 0 0 1vh; font-size: clamp(14px, 2.6vh, 28px); font-weight: 900; }
.sa-side ol { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 0.7vh; }
.sa-side li { display: grid; grid-template-columns: 2.6vh 1fr auto; align-items: center; gap: 1vh;
  font-size: clamp(12px, 2.1vh, 22px); }
.sa-side li[data-online='false'] { opacity: 0.5; }
.sa-lane-label { color: #555b63; font-size: 0.8em; display: block; }
.sa-anon { font-style: italic; }
.sa-free { color: #8a9097; font-style: italic; }
.sa-muted { color: #6a7078; margin: 0; font-size: clamp(12px, 2vh, 20px); }
.sa-join { align-self: center; display: flex; flex-direction: column; align-items: center; gap: 0.8vh;
  padding: 2vh 2.6vh; }
.sa-join svg { width: min(40vh, 26vw); height: auto; }
.sa-join b { font-size: clamp(18px, 3.6vh, 36px); font-weight: 900; }
.sa-url { font-family: ui-monospace, monospace; font-size: clamp(12px, 1.8vh, 18px); word-break: break-all; }
.sa-code { font-size: clamp(16px, 3.2vh, 32px); font-weight: 900; font-variant-numeric: tabular-nums; }
/* The small QR Code of a race: stacked in a narrow card, so it takes little room from the track. */
.sa-mini { position: absolute; right: 1.6vh; bottom: 1.6vh; box-sizing: border-box; width: max(120px, 18vh);
  display: flex; flex-direction: column; align-items: center; gap: 0.8vh; padding: 1.2vh; text-align: center; }
.sa-mini svg { display: block; width: 100%; height: auto; }
.sa-mini div { display: flex; flex-direction: column; gap: 0.3vh; font-size: clamp(11px, 1.6vh, 18px); line-height: 1.2; }
.sa-mini .sa-code { font-size: clamp(12px, 2.1vh, 22px); }
.sa-results { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
  background: rgba(20,22,26,0.45); }
.sa-results .sa-card { padding: 3vh 4vh; min-width: min(110vh, 80vw); }
.sa-results h1 { margin: 0 0 2vh; font-size: clamp(24px, 6vh, 64px); font-weight: 900; text-align: center; }
.sa-results table { width: 100%; border-collapse: collapse; font-size: clamp(14px, 3vh, 32px); }
.sa-results th { text-align: left; color: #6a7078; font-size: 0.6em; padding: 0 1vh 1vh; }
.sa-results td { padding: 0.8vh 1vh; border-top: 2px solid #eceef1; }
.sa-results td.sa-num, .sa-results th.sa-num { text-align: right; font-variant-numeric: tabular-nums; }
.sa-results .sa-driver { display: flex; align-items: center; gap: 1.2vh; }
.sa-results p { margin: 2vh 0 0; text-align: center; }
.sa-round { position: absolute; top: 8.4vh; left: 50%; transform: translateX(-50%); padding: 0.4vh 1.8vh;
  font-size: clamp(12px, 2.4vh, 26px); white-space: nowrap; }
.sa-display[data-phase='countdown'] .sa-round { top: 19vh; }
.sa-cup ol li { grid-template-columns: 2.6vh 2.6vh 1fr auto; }
.sa-results td.sa-total { font-weight: 900; }
.sa-results tr[data-position='1'] td { background: #fff3c4; }
.sa-sound { position: absolute; top: 2vh; right: 1.6vh; display: flex; align-items: center; gap: 1vh;
  padding: 0.6vh 1.4vh; border: 0; font: inherit; font-size: clamp(14px, 2.6vh, 28px); color: inherit; cursor: pointer; }
.sa-sound[data-status='blocked'] { background: #fff3c4; }
.sa-results .sa-sub { margin: -1vh 0 1.6vh; text-align: center; color: #6a7078; font-size: clamp(14px, 2.4vh, 26px); }
`;

type Context = ExperienceUiContext<SuperautoramaPublicState>;

/** Mounts the Display in `element`; returns the unmount function that removes everything it created. */
export function mountSuperautoramaDisplay(
  element: HTMLElement,
  context: Context,
  createRenderer: (doc: Document) => Renderer = createCanvas2dRenderer,
  createSound: (win: (Window & typeof globalThis) | null) => SoundBoard = createWebAudioSoundBoard,
): () => void {
  const doc = element.ownerDocument;
  const win = doc.defaultView;
  const t: Translate = (key, params) => context.t(key, params);
  const time = (ms: number) => formatRaceTime(t, context.locale, ms);
  const configuration = configurationOf(context.configuration);
  const roomTracks = resolveRoomTracks(configuration);
  /** Static layers per track of the room, built the first time that track is shown. */
  const staticsByTrack = new Map<number, StaticScene>();
  const staticsFor = (index: number): StaticScene => {
    const bounded = Math.min(Math.max(index, 0), roomTracks.length - 1);
    let built = staticsByTrack.get(bounded);
    if (!built) {
      const spec = (roomTracks[bounded] ?? roomTracks[0])?.spec;
      if (!spec) throw new Error('no track to draw');
      built = buildStaticScene(buildTrack(spec, configuration.lanes), configuration.difficulty);
      staticsByTrack.set(bounded, built);
    }
    return built;
  };
  const trackLabel = (track: RoomTrack | undefined): string =>
    track?.preset
      ? t(`superautorama.track.${track.preset}`)
      : (track?.name ?? t('superautorama.track.custom'));
  const model = createDisplayModel({ deslotPenaltyMs: configuration.deslotPenaltyMs });

  const style = el(doc, 'style');
  style.textContent = CSS;
  const root = el(doc, 'div', 'sa-display');
  root.dataset.testid = 'superautorama-display';
  const renderer = createRenderer(doc);
  renderer.mount(root);

  const phase = el(doc, 'div', 'sa-phase sa-card');
  phase.dataset.testid = 'superautorama-phase';
  // In a cup: the round and its track, under the phase.
  const roundCard = el(doc, 'div', 'sa-round sa-card');
  roundCard.dataset.testid = 'superautorama-round';
  const tower = el(doc, 'ol', 'sa-tower sa-card');
  tower.setAttribute('aria-label', t('superautorama.display.standings'));
  const banner = el(doc, 'div', 'sa-banner');
  // Countdown lights in the HUD, only for a track with no free grass to draw them on.
  const hudLights = el(doc, 'div', 'sa-hud-lights');
  hudLights.dataset.testid = 'superautorama-lights';
  const hudBulbs = [el(doc, 'i'), el(doc, 'i'), el(doc, 'i')];
  hudLights.append(...hudBulbs);

  // Lobby: on the left the lanes and the waiting list, then the cup standings and the best laps in a second column;
  // the join QR Code on the right.
  const lobby = el(doc, 'div', 'sa-lobby');
  const side = el(doc, 'div', 'sa-side');
  const seatsColumn = el(doc, 'div', 'sa-col');
  const recordsColumn = el(doc, 'div', 'sa-col');
  const lanesSection = el(doc, 'section', 'sa-card');
  lanesSection.dataset.testid = 'superautorama-lanes';
  const lanesList = el(doc, 'ol');
  const gridLine = el(doc, 'p', 'sa-muted');
  lanesSection.append(
    el(doc, 'h2', '', t('superautorama.display.lanesTitle')),
    lanesList,
    gridLine,
  );
  const waitingSection = el(doc, 'section', 'sa-card');
  const waitingTitle = el(doc, 'h2');
  const waitingList = el(doc, 'ol');
  waitingSection.append(waitingTitle, waitingList);
  const bestSection = el(doc, 'section', 'sa-card');
  bestSection.dataset.testid = 'superautorama-best-laps';
  const bestList = el(doc, 'ol');
  const bestEmpty = el(doc, 'p', 'sa-muted', t('superautorama.display.bestLapsEmpty'));
  bestSection.append(
    el(doc, 'h2', '', t('superautorama.display.bestLapsTitle')),
    bestList,
    bestEmpty,
  );
  const cupSection = el(doc, 'section', 'sa-card sa-cup');
  cupSection.dataset.testid = 'superautorama-cup-standings';
  const cupList = el(doc, 'ol');
  const cupEmpty = el(doc, 'p', 'sa-muted', t('superautorama.display.cupEmpty'));
  cupSection.append(el(doc, 'h2', '', t('superautorama.display.cupTitle')), cupList, cupEmpty);
  seatsColumn.append(lanesSection, waitingSection);
  recordsColumn.append(cupSection, bestSection);
  side.append(seatsColumn, recordsColumn);

  const join = context.join ?? null;
  const bigJoin = el(doc, 'div', 'sa-join sa-card');
  bigJoin.dataset.testid = 'superautorama-join';
  const miniJoin = el(doc, 'div', 'sa-mini sa-card');
  miniJoin.dataset.testid = 'superautorama-join-mini';
  if (join) {
    const qrLabel = t('superautorama.display.joinQrLabel', { url: join.url });
    const code = t('superautorama.display.joinCode', {
      // A no-break space: the code never splits across lines, even in the narrow card of a race.
      code: `${join.publicCode.slice(0, 3)}\u00a0${join.publicCode.slice(3)}`,
    });
    bigJoin.append(
      el(doc, 'b', '', t('superautorama.display.joinTitle')),
      createJoinQr(doc, join.url, qrLabel),
      el(doc, 'span', 'sa-url', join.url.replace(/^https?:\/\//, '')),
      el(doc, 'span', 'sa-code', code),
    );
    const miniText = el(doc, 'div');
    miniText.append(
      el(doc, 'b', '', t('superautorama.display.joinTitle')),
      el(doc, 'span', 'sa-code', code),
    );
    miniJoin.append(createJoinQr(doc, join.url, qrLabel), miniText);
  }
  lobby.append(side, bigJoin);

  const results = el(doc, 'div', 'sa-results');
  results.dataset.testid = 'superautorama-results';
  const resultsCard = el(doc, 'div', 'sa-card');
  const resultsTitle = el(doc, 'h1');
  const resultsBody = el(doc, 'tbody');
  const resultsBack = el(doc, 'p', 'sa-muted');
  const table = el(doc, 'table');
  const resultsHead = el(doc, 'tr');
  const thead = el(doc, 'thead');
  thead.append(resultsHead);
  table.append(thead, resultsBody);
  resultsCard.append(resultsTitle, table, resultsBack);
  results.append(resultsCard);

  // The cup podium: the final standings with the points of every round.
  const podium = el(doc, 'div', 'sa-results');
  podium.dataset.testid = 'superautorama-podium';
  const podiumCard = el(doc, 'div', 'sa-card');
  const podiumSub = el(doc, 'p', 'sa-sub');
  const podiumHead = el(doc, 'tr');
  const podiumBody = el(doc, 'tbody');
  const podiumBack = el(doc, 'p', 'sa-muted');
  const podiumTable = el(doc, 'table');
  const podiumThead = el(doc, 'thead');
  podiumThead.append(podiumHead);
  podiumTable.append(podiumThead, podiumBody);
  podiumCard.append(
    el(doc, 'h1', '', t('superautorama.display.phase.podium')),
    podiumSub,
    podiumTable,
    podiumBack,
  );
  podium.append(podiumCard);

  // Nothing but the track until the first state arrives.
  for (const node of [tower, roundCard, banner, hudLights, lobby, miniJoin, results, podium]) {
    node.hidden = true;
  }
  // Last, so it stays clickable above the results and the podium.
  const soundButton = el(doc, 'button', 'sa-sound sa-card');
  soundButton.type = 'button';
  soundButton.dataset.testid = 'superautorama-sound';
  root.append(
    tower,
    phase,
    roundCard,
    hudLights,
    banner,
    lobby,
    miniJoin,
    results,
    podium,
    soundButton,
  );
  element.append(style, root);

  const sound = createSound(win);
  const director = createSoundDirector();
  function renderSound(): void {
    const status = sound.status();
    soundButton.hidden = status === 'unavailable';
    soundButton.dataset.status = status;
    const label =
      status === 'on'
        ? t('superautorama.display.soundMute')
        : status === 'muted'
          ? t('superautorama.display.soundUnmute')
          : t('superautorama.display.soundBlocked');
    soundButton.title = label;
    soundButton.setAttribute('aria-label', label);
    soundButton.setAttribute('aria-pressed', String(status === 'on'));
    // Icon only once the sound works; while blocked, say what to do.
    soundButton.textContent =
      status === 'blocked'
        ? `${SOUND_ICONS.off} ${label}`
        : status === 'on'
          ? SOUND_ICONS.on
          : SOUND_ICONS.off;
  }
  soundButton.addEventListener('click', () => {
    if (sound.status() === 'on') sound.mute();
    else sound.enable();
  });
  // Any gesture on the page lifts the browser's block, but never undoes a mute.
  const onGesture = (event: Event) => {
    if (event.target instanceof Node && soundButton.contains(event.target)) return;
    if (sound.status() === 'blocked') sound.enable();
  };
  doc.addEventListener('pointerdown', onGesture);
  doc.addEventListener('keydown', onGesture);
  const offSound = sound.onChange(renderSound);
  renderSound();

  const swatch = (lane: number) => {
    const node = el(doc, 'span', 'sa-swatch');
    node.style.setProperty('--sa-car', laneColor(lane).fill);
    return node;
  };
  const colorName = (lane: number) => t(laneColor(lane).nameKey);
  /** A player who left keeps the car but loses the nickname (ADR-0012): show the car colour instead. */
  const driver = (nickname: string | undefined, lane: number) =>
    nickname
      ? el(doc, 'span', 'sa-name', nickname)
      : el(doc, 'span', 'sa-name sa-anon', colorName(lane));

  function renderLobby(state: SuperautoramaPublicState): void {
    lanesList.replaceChildren(
      ...Array.from({ length: configuration.lanes }, (_, lane) => {
        const seat = state.seats.find((entry) => entry.lane === lane);
        const item = el(doc, 'li');
        item.dataset.online = String(seat?.online ?? true);
        const label = el(doc, 'span');
        label.append(
          el(
            doc,
            'span',
            'sa-lane-label',
            t('superautorama.display.laneName', {
              number: lane + 1,
              color: colorName(lane),
            }),
          ),
          seat
            ? driver(seat.nickname, lane)
            : el(doc, 'span', 'sa-free', t('superautorama.display.laneFree')),
        );
        item.append(swatch(lane), label);
        return item;
      }),
    );
    gridLine.textContent = t('superautorama.display.grid', { count: state.seats.length });
    waitingSection.hidden = state.waiting.length === 0;
    waitingTitle.textContent = t('superautorama.display.waitingTitle', {
      count: state.waiting.length,
    });
    waitingList.replaceChildren(
      ...state.waiting.map((entry, index) => {
        const item = el(doc, 'li');
        item.append(
          el(doc, 'span', 'sa-pos', formatNumber(context.locale, index + 1)),
          el(doc, 'span', 'sa-name', entry.nickname),
        );
        return item;
      }),
    );
    cupSection.hidden = state.cup === null;
    const lines = state.cup?.standings.slice(0, 8) ?? [];
    cupEmpty.hidden = lines.length > 0;
    cupList.replaceChildren(
      ...lines.map((line) => {
        const item = el(doc, 'li');
        item.append(
          el(doc, 'span', 'sa-pos', formatNumber(context.locale, line.position)),
          swatch(line.lane),
          driver(line.nickname, line.lane),
          el(doc, 'span', 'sa-tag', t('superautorama.display.points', { count: line.points })),
        );
        return item;
      }),
    );
    const best = state.bestLaps.slice(0, 8);
    bestEmpty.hidden = best.length > 0;
    bestList.replaceChildren(
      ...best.map((entry) => {
        const item = el(doc, 'li');
        item.append(
          swatch(entry.lane),
          driver(entry.nickname, entry.lane),
          el(doc, 'span', 'sa-tag', time(entry.lapMs)),
        );
        return item;
      }),
    );
  }

  function renderTower(state: SuperautoramaPublicState): void {
    const nicknames = new Map(state.seats.map((seat) => [seat.participantId, seat.nickname]));
    for (const participant of context.getSnapshot().participants) {
      if (!nicknames.has(participant.participantId)) {
        nicknames.set(participant.participantId, participant.nickname);
      }
    }
    nicknames.delete('');
    const cars = [...state.cars].sort((a, b) => a.position - b.position);
    tower.hidden = cars.length === 0 || state.phase === 'lobby' || state.phase === 'results';
    tower.replaceChildren(
      ...cars.map((car) => {
        const row = el(doc, 'li', 'sa-row');
        row.dataset.status = car.status;
        const tag =
          car.status === 'off'
            ? t('superautorama.display.carOff')
            : car.status === 'fin'
              ? t('superautorama.display.carFinished')
              : car.status === 'dnf'
                ? t('superautorama.display.carDnf')
                : car.status === 'out'
                  ? t('superautorama.display.carOut')
                  : t('superautorama.display.carLap', {
                      lap: Math.min(car.lap + 1, state.laps),
                    });
        // The power-up held (GDD §13): a pictogram, with its name for screen readers and on hover.
        const held = el(doc, 'span', 'sa-held');
        if (car.powerUp) {
          const label = t('superautorama.display.powerUpHeld', {
            name: t(`superautorama.powerUp.${car.powerUp}`),
          });
          held.textContent = POWER_UP_ICONS[car.powerUp];
          held.title = label;
          held.setAttribute('role', 'img');
          held.setAttribute('aria-label', label);
          held.dataset.powerUp = car.powerUp;
        }
        row.append(
          el(doc, 'span', 'sa-pos', formatNumber(context.locale, car.position)),
          swatch(car.lane),
          driver(nicknames.get(car.participantId), car.lane),
          el(doc, 'span', 'sa-tag', tag),
          held,
        );
        return row;
      }),
    );
  }

  const headCell = (text: string, className = '') => el(doc, 'th', className, text);

  function renderResults(state: SuperautoramaPublicState): void {
    const cup = state.cup;
    resultsTitle.textContent = cup
      ? t('superautorama.display.roundResultsTitle', { round: cup.round + 1, rounds: cup.rounds })
      : t('superautorama.display.resultsTitle');
    resultsHead.replaceChildren(
      headCell(t('superautorama.display.colPosition'), 'sa-num'),
      headCell(t('superautorama.display.colDriver')),
      headCell(t('superautorama.display.colTime'), 'sa-num'),
      headCell(t('superautorama.display.colBestLap'), 'sa-num'),
      ...(cup ? [headCell(t('superautorama.display.colPoints'), 'sa-num')] : []),
    );
    const rows = [...(state.results ?? [])].sort((a, b) => a.position - b.position);
    resultsBody.replaceChildren(
      ...rows.map((row) => {
        const tr = el(doc, 'tr');
        const driverCell = el(doc, 'td');
        const inner = el(doc, 'span', 'sa-driver');
        inner.append(swatch(row.lane), driver(row.nickname, row.lane));
        driverCell.append(inner);
        tr.append(
          el(doc, 'td', 'sa-num', formatNumber(context.locale, row.position)),
          driverCell,
          el(
            doc,
            'td',
            'sa-num',
            row.raceMs !== null
              ? time(row.raceMs)
              : row.outLap !== null
                ? t('superautorama.display.outOnLap', { lap: row.outLap })
                : t('superautorama.display.dnf'),
          ),
          el(
            doc,
            'td',
            'sa-num',
            row.bestLapMs === null ? t('superautorama.display.noTime') : time(row.bestLapMs),
          ),
          ...(cup
            ? [
                el(
                  doc,
                  'td',
                  'sa-num sa-total',
                  t('superautorama.display.points', { count: row.points ?? 0 }),
                ),
              ]
            : []),
        );
        return tr;
      }),
    );
    const left =
      state.resultsEndTick === null
        ? 0
        : Math.max(0, Math.ceil((state.resultsEndTick - state.tick) / TICKS_PER_SECOND));
    resultsBack.hidden = state.resultsEndTick === null;
    // After the last round of a cup the podium follows, not the lobby.
    resultsBack.textContent =
      cup && cup.done >= cup.rounds
        ? t('superautorama.display.resultsPodium', { count: left })
        : t('superautorama.display.resultsBack', { count: left });
  }

  function renderPodium(state: SuperautoramaPublicState): void {
    const cup = state.cup;
    if (!cup) return;
    podiumSub.hidden = cup.done >= cup.rounds;
    podiumSub.textContent = t('superautorama.display.podiumEnded', {
      done: cup.done,
      rounds: cup.rounds,
    });
    podiumHead.replaceChildren(
      headCell(t('superautorama.display.colPosition'), 'sa-num'),
      headCell(t('superautorama.display.colDriver')),
      ...Array.from({ length: cup.done }, (_, round) =>
        headCell(t('superautorama.display.colRound', { round: round + 1 }), 'sa-num'),
      ),
      headCell(t('superautorama.display.colTotal'), 'sa-num'),
    );
    podiumBody.replaceChildren(
      ...cup.standings.map((line) => {
        const tr = el(doc, 'tr');
        tr.dataset.position = String(line.position);
        const driverCell = el(doc, 'td');
        const inner = el(doc, 'span', 'sa-driver');
        inner.append(swatch(line.lane), driver(line.nickname, line.lane));
        driverCell.append(inner);
        tr.append(
          el(doc, 'td', 'sa-num', formatNumber(context.locale, line.position)),
          driverCell,
          ...Array.from({ length: cup.done }, (_, round) => {
            const points = line.rounds[round] ?? null;
            return el(
              doc,
              'td',
              'sa-num',
              points === null
                ? t('superautorama.display.noTime')
                : formatNumber(context.locale, points),
            );
          }),
          el(
            doc,
            'td',
            'sa-num sa-total',
            t('superautorama.display.points', { count: line.points }),
          ),
        );
        return tr;
      }),
    );
    const left =
      cup.podiumEndTick === null
        ? 0
        : Math.max(0, Math.ceil((cup.podiumEndTick - state.tick) / TICKS_PER_SECOND));
    podiumBack.textContent = t('superautorama.display.podiumBack', { count: left });
  }

  function leaderLap(state: SuperautoramaPublicState): number {
    const laps = state.cars.map((car) => car.lap);
    return Math.min(Math.max(0, ...laps) + 1, state.laps);
  }

  function racingPhase(state: SuperautoramaPublicState): string {
    const lap = leaderLap(state);
    if (configuration.mode !== 'elimination') {
      return t('superautorama.display.phase.racing', { lap, laps: state.laps });
    }
    const left = state.cars.filter(
      (car) => car.status === 'run' || car.status === 'off' || car.status === 'fin',
    ).length;
    return t('superautorama.display.phase.racingElimination', {
      lap,
      laps: state.laps,
      count: left,
    });
  }

  /** The car that went out of an elimination race in the last `OUT_BANNER_TICKS`, named for the banner. */
  function justOut(state: SuperautoramaPublicState): string | null {
    if (state.phase !== 'racing') return null;
    const recent = state.cars
      .filter((car) => car.outTick !== null && state.tick - car.outTick < OUT_BANNER_TICKS)
      .sort((a, b) => (b.outTick ?? 0) - (a.outTick ?? 0))[0];
    if (!recent) return null;
    const seat = state.seats.find((entry) => entry.participantId === recent.participantId);
    return t('superautorama.display.carOutBanner', {
      name: seat?.nickname ? seat.nickname : colorName(recent.lane),
    });
  }

  let lastPublic: unknown;
  let latest: SuperautoramaPublicState | null = null;
  let hudKey = '';

  function readSnapshot(): void {
    const snapshot = context.getSnapshot();
    if (snapshot.publicState === lastPublic) return;
    lastPublic = snapshot.publicState;
    if (!isPublicState(snapshot.publicState)) return;
    const state = snapshot.publicState;
    latest = state;
    model.push(state, performance.now());
    sound.setMusic(musicFor(state.phase));

    const sinceGo = state.goTick === null ? -1 : state.tick - state.goTick;
    const graceLeft =
      state.graceEndTick === null
        ? null
        : Math.max(0, Math.ceil((state.graceEndTick - state.tick) / TICKS_PER_SECOND));
    const resultsLeft =
      state.resultsEndTick === null
        ? null
        : Math.ceil((state.resultsEndTick - state.tick) / TICKS_PER_SECOND);
    const podiumLeft =
      state.cup?.podiumEndTick == null
        ? null
        : Math.ceil((state.cup.podiumEndTick - state.tick) / TICKS_PER_SECOND);
    const key = JSON.stringify([
      state.phase,
      state.raceId,
      state.laps,
      state.seats,
      state.waiting,
      state.bestLaps,
      state.cars.map((car) => [car.lane, car.position, car.lap, car.status]),
      state.results,
      state.cup && { ...state.cup, podiumEndTick: null },
      graceLeft,
      resultsLeft,
      podiumLeft,
      sinceGo >= 0 && sinceGo < TICKS_PER_SECOND,
      justOut(state),
    ]);
    if (key === hudKey) return;
    hudKey = key;

    root.dataset.phase = state.phase;
    phase.dataset.phase = state.phase;
    phase.textContent =
      state.phase === 'racing'
        ? racingPhase(state)
        : state.phase === 'lobby' && configuration.mode === 'elimination'
          ? t('superautorama.display.phase.lobbyElimination')
          : t(`superautorama.display.phase.${state.phase}`);

    const cup = state.cup;
    root.dataset.cup = String(cup !== null);
    roundCard.hidden = cup === null || state.phase === 'podium';
    if (cup) {
      roundCard.textContent = t('superautorama.display.cupRound', {
        round: cup.round + 1,
        rounds: cup.rounds,
        track: trackLabel(roomTracks[cup.round]),
      });
    }

    const inLobby = state.phase === 'lobby';
    lobby.hidden = !inLobby;
    bigJoin.hidden = join === null;
    miniJoin.hidden = join === null || inLobby;
    results.hidden = state.phase !== 'results';
    podium.hidden = state.phase !== 'podium';
    if (inLobby) renderLobby(state);
    renderTower(state);
    if (state.phase === 'results') renderResults(state);
    if (state.phase === 'podium') renderPodium(state);

    const outBanner = justOut(state);
    if (state.phase === 'racing' && sinceGo >= 0 && sinceGo < TICKS_PER_SECOND) {
      banner.hidden = false;
      banner.dataset.kind = 'go';
      banner.textContent = t('superautorama.display.go');
    } else if (outBanner !== null) {
      banner.hidden = false;
      banner.dataset.kind = 'out';
      banner.textContent = outBanner;
    } else if (state.phase === 'racing' && graceLeft !== null) {
      banner.hidden = false;
      banner.dataset.kind = 'grace';
      banner.textContent = t('superautorama.display.grace', { count: graceLeft });
    } else {
      banner.hidden = true;
    }
  }

  /** Lobby: the seated players' cars wait on the grid, just behind the start line. */
  function gridCars(state: SuperautoramaPublicState): SceneCar[] {
    return state.seats.map((seat) => ({
      lane: seat.lane,
      s: -CAR_LENGTH * 0.8,
      status: 'run',
      warn: false,
      offElapsedMs: null,
      offSpeed: 0,
      penaltyLeftMs: 0,
    }));
  }

  // The cards that stay up during a race; the track keeps clear of them (GDD §7). Each keeps the largest box it had
  // in the current race, so the track moves at most when a card grows, and between races it stays where it was.
  const raceCards = [tower, phase, roundCard, soundButton, miniJoin];
  let room = new Map<HTMLElement, ScreenRect>();
  let roomRace: number | null = null;
  let viewKey = '';
  let viewStatics: StaticScene | null = null;
  let view: ViewRect | null = null;
  function trackView(
    statics: StaticScene,
    state: SuperautoramaPublicState | null,
  ): ViewRect | null {
    const box = root.getBoundingClientRect();
    if (state && (state.phase === 'countdown' || state.phase === 'racing')) {
      if (roomRace !== state.raceId) {
        roomRace = state.raceId;
        room = new Map();
      }
      for (const card of raceCards) {
        if (card.hidden) continue;
        const rect = card.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) continue;
        const x = rect.left - box.left;
        const y = rect.top - box.top;
        const had = room.get(card);
        room.set(
          card,
          had
            ? {
                x: Math.min(had.x, x),
                y: Math.min(had.y, y),
                width: Math.max(had.x + had.width, x + rect.width) - Math.min(had.x, x),
                height: Math.max(had.y + had.height, y + rect.height) - Math.min(had.y, y),
              }
            : { x, y, width: rect.width, height: rect.height },
        );
      }
    }
    const cards = [...room.values()];
    const key = JSON.stringify([
      box.width,
      box.height,
      cards.map((card) => [card.x, card.y, card.width, card.height].map(Math.round)),
    ]);
    if (key !== viewKey || statics !== viewStatics) {
      viewKey = key;
      viewStatics = statics;
      view = fitTrackView(
        statics.track,
        { x: 0, y: 0, width: box.width, height: box.height },
        cards,
      );
    }
    return view;
  }

  let shownLights = '';
  function draw(): void {
    readSnapshot();
    const now = performance.now();
    const frame = model.sample(now);
    const state = frame?.state ?? latest;
    const statics = staticsFor(state?.cup?.round ?? 0);
    const cars: readonly SceneCar[] =
      frame && frame.cars.length > 0 ? frame.cars : state?.phase === 'lobby' ? gridCars(state) : [];
    const lights =
      frame && (frame.state.phase === 'countdown' || frame.state.phase === 'racing')
        ? countdownLights(frame.state.goTick, frame.tick, TICKS_PER_SECOND)
        : null;
    // Bananas from the earlier of the two states being blended, so one goes only once the car has reached it.
    const bananas = (frame?.state.bananas ?? []).map((banana) => ({
      lane: banana.lane,
      s: banana.s / WIRE_SCALE,
    }));
    const scene = buildScene(statics, { cars, timeMs: now, lights, bananas });
    // The HUD follows the latest state, not the one drawn ~60 ms in the past.
    const fitted = trackView(statics, latest);
    // The view fills the screen: grass runs to its edges instead of a letterbox.
    renderer.draw(fitted ? { ...scene, view: fitted, background: COLORS.grass } : scene);
    for (const cue of director.lights(lights)) sound.play(cue);
    sound.setEngines(engineVoices(frame?.state.phase, frame?.cars ?? []));
    const lightsKey =
      statics.lightsAt === null && lights ? `${String(lights.red)}:${String(lights.green)}` : '';
    if (lightsKey !== shownLights) {
      shownLights = lightsKey;
      hudLights.hidden = lightsKey === '';
      hudBulbs.forEach((bulb, index) => {
        bulb.dataset.on = lights?.green ? 'green' : index < (lights?.red ?? 0) ? 'red' : 'off';
      });
    }
  }

  let frameId = 0;
  const raf = (run: () => void) => (win ?? window).requestAnimationFrame(run);
  function loop(): void {
    draw();
    frameId = raf(loop);
  }
  const onResize = () => {
    renderer.resize();
    // The cards are sized from the screen height: measure them again in the race.
    room = new Map();
    roomRace = null;
  };
  win?.addEventListener('resize', onResize);
  readSnapshot();
  frameId = raf(loop);
  const unsubscribe = context.subscribe(readSnapshot);
  const offEvent = context.onEvent((event) => {
    for (const cue of director.event(event, latest)) sound.play(cue);
  });

  return () => {
    unsubscribe();
    offEvent();
    offSound();
    doc.removeEventListener('pointerdown', onGesture);
    doc.removeEventListener('keydown', onGesture);
    sound.destroy();
    (win ?? window).cancelAnimationFrame(frameId);
    win?.removeEventListener('resize', onResize);
    renderer.destroy();
    style.remove();
    root.remove();
  };
}
