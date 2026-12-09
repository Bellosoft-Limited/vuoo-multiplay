import { createTestTranslator } from '@vuoo/experience-sdk/testing';
import type { Locale } from '@vuoo/i18n';
import { describe, expect, it } from 'vitest';

import { catalogs } from '../catalogs.js';
import {
  BODY_H,
  BODY_W,
  GRID_H,
  GRID_W,
  SUBTILE,
  type FirewaterPublicState,
} from '../contracts.js';
import { levelSchema, levelTimeLimitMs, type Level } from '../rules/level.js';
import { BUILT_IN_LEVELS } from '../rules/levels/index.js';
import { lobbyPublicState, testLevel } from '../rules/test-support.js';
import { linkColor, moverShapes } from './art-world.js';
import { viewOf } from './interpolation.js';
import {
  buildScene,
  LAYER_NAMES,
  staticLayers,
  type LayerName,
  type Scene,
  type SceneEffect,
  type SceneInput,
  type Shape,
} from './scene.js';

// A level of our own, so these tests do not follow the built-in layouts as they are tuned.
const tiles = Array.from({ length: GRID_H }, (_, y) => {
  if (y === 0 || y === GRID_H - 1) return '#'.repeat(GRID_W);
  if (y === 16) return '######LLL##WWW##AAA#############';
  if (y === 10) return `#${'.'.repeat(19)}----${'.'.repeat(7)}#`;
  return `#${'.'.repeat(GRID_W - 2)}#`;
});
const LEVEL: Level = levelSchema.parse({
  id: 'scene-test',
  tiles,
  spawns: { fire: [2, 15], water: [4, 15] },
  doors: { fire: [25, 15], water: [28, 15] },
  gems: [
    { element: 'fire', at: [7, 13] },
    { element: 'water', at: [12, 13] },
    { element: 'fire', at: [17, 12] },
  ],
  devices: [
    { id: 'lever1', kind: 'lever', at: [20, 15] },
    { id: 'button1', kind: 'button', at: [22, 15] },
  ],
  movers: [
    {
      id: 'lift',
      kind: 'platform',
      size: [3, 1],
      from: [8, 10],
      to: [8, 6],
      speed: 2,
      triggeredBy: ['lever1'],
    },
    {
      id: 'gate',
      kind: 'gate',
      size: [1, 3],
      from: [23, 12],
      to: [23, 9],
      speed: 4,
      triggeredBy: ['button1'],
    },
  ],
  timeLimitSeconds: 180,
});
const STATICS = staticLayers(LEVEL);
const JOIN = { url: 'https://vuoo.test/j/ABC234', publicCode: 'ABC234' };
const ROLES: FirewaterPublicState['roles'] = {
  fire: { participantId: 'p-ana', nickname: 'Ana', online: true },
  water: { participantId: 'p-bia', nickname: 'Bia', online: true },
};

function state(overrides: Partial<FirewaterPublicState> = {}): FirewaterPublicState {
  return {
    ...lobbyPublicState({
      level: LEVEL,
      levelIndex: 1,
      hearts: 3,
      timeLimitMs: levelTimeLimitMs(LEVEL),
      roles: ROLES,
    }),
    ...overrides,
  };
}

function playing(overrides: Partial<FirewaterPublicState> = {}): FirewaterPublicState {
  return state({ phase: 'playing', attempt: 1, tick: 3000, ...overrides });
}

function scene(
  publicState: FirewaterPublicState | null,
  options: Partial<SceneInput> & { locale?: Locale } = {},
): Scene {
  const locale = options.locale ?? 'en-GB';
  const t = createTestTranslator(locale, catalogs);
  return buildScene(STATICS, {
    view: publicState ? viewOf(publicState) : null,
    timeMs: 5000,
    effects: [],
    kit: { t: (key, params) => t(key, params), locale, levels: BUILT_IN_LEVELS },
    maxHearts: 3,
    join: JOIN,
    miniQr: publicState !== null && publicState.phase !== 'lobby',
    ...options,
  });
}

function flatten(shapes: readonly Shape[]): Shape[] {
  return shapes.flatMap((shape) =>
    shape.kind === 'group' ? [shape, ...flatten(shape.children)] : [shape],
  );
}

const isArrow = (shape: Shape) => shape.tag?.startsWith('mover-arrow:') === true;

/** The shape and its children without their tags. */
function untagged(shape: Shape): Shape {
  const bare = { ...shape, tag: undefined };
  return bare.kind === 'group' ? { ...bare, children: bare.children.map(untagged) } : bare;
}

function layer(built: Scene, name: LayerName): Shape[] {
  return flatten(built.layers.find((entry) => entry.name === name)?.shapes ?? []);
}

const tagsOf = (built: Scene, name: LayerName) =>
  layer(built, name).flatMap((shape) => (shape.tag === undefined ? [] : [shape.tag]));

const textsOf = (built: Scene, name: LayerName) =>
  layer(built, name).flatMap((shape) => (shape.kind === 'text' ? [shape.text] : []));

function tagged(built: Scene, name: LayerName, tag: string): Shape | undefined {
  return layer(built, name).find((shape) => shape.tag === tag);
}

/** The box (in tiles) a rectangle or a straight-edged path covers; `null` for other shapes. */
function boundsOf(shape: Shape): { x0: number; y0: number; x1: number; y1: number } | null {
  if (shape.kind === 'rect') {
    return { x0: shape.x, y0: shape.y, x1: shape.x + shape.w, y1: shape.y + shape.h };
  }
  if (shape.kind !== 'path') return null;
  const points = shape.commands.flatMap((command) => {
    if (command[0] === 'Z' || command[0] === 'A') return [];
    const [, ...values] = command;
    return values.flatMap((value, index) =>
      index % 2 === 0 ? [[value, values[index + 1] ?? 0]] : [],
    );
  });
  if (points.length === 0) return null;
  const xs = points.map(([x]) => x ?? 0);
  const ys = points.map(([, y]) => y ?? 0);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

describe('scene', () => {
  it('stacks the layers in drawing order, pools in front of the characters', () => {
    const built = scene(playing());
    expect(built.layers.map((entry) => entry.name)).toEqual([...LAYER_NAMES]);
    expect(LAYER_NAMES.indexOf('pools')).toBeGreaterThan(LAYER_NAMES.indexOf('characters'));
    expect(built).toMatchObject({ width: GRID_W, height: GRID_H });
  });

  it('hands over the background and tiles by identity, frame after frame', () => {
    const first = scene(playing());
    const second = scene(playing({ tick: 3003 }), { timeMs: 6000 });
    for (const name of ['background', 'tiles'] as const) {
      const a = first.layers.find((entry) => entry.name === name);
      const b = second.layers.find((entry) => entry.name === name);
      expect(a?.static).toBe(true);
      expect(a?.shapes).toBe(b?.shapes);
    }
    expect(first.layers.filter((entry) => entry.static).map((entry) => entry.name)).toEqual([
      'background',
      'tiles',
    ]);
  });

  it('is deterministic: the same input gives the same scene', () => {
    expect(scene(playing())).toEqual(scene(playing()));
  });

  it('draws only a background before the first state', () => {
    const built = scene(null);
    expect(layer(built, 'characters')).toEqual([]);
    expect(layer(built, 'hud')).toEqual([]);
    expect(layer(built, 'overlays')).toEqual([]);
  });

  describe('lobby', () => {
    it('shows the level, the role slots and a large QR Code slot, and no HUD', () => {
      const built = scene(state({ roles: { fire: ROLES.fire, water: null } }));
      const texts = textsOf(built, 'overlays');
      expect(texts).toEqual(
        expect.arrayContaining([
          'Level 2: Hold On',
          'Scan to play',
          'Room code: ABC 234',
          'Fire',
          'Ana',
          'Water',
          'Waiting for a player…',
        ]),
      );
      expect(texts.join(' ')).toContain('start the level from Game controls');
      expect(tagsOf(built, 'overlays')).toContain('qr:lobby');
      expect(layer(built, 'hud')).toEqual([]);
    });

    it('draws both characters at their spawns, the one without a player faded', () => {
      const built = scene(state({ roles: { fire: ROLES.fire, water: null } }));
      expect(tagged(built, 'characters', 'character:fire')).toMatchObject({ alpha: 1 });
      expect(tagged(built, 'characters', 'character:water')).toMatchObject({ alpha: 0.4 });
    });

    it('says when both players are here', () => {
      const texts = textsOf(scene(state()), 'overlays');
      expect(texts).toContain('Both players are here!');
      expect(texts).toContain('Waiting for the host to start the level');
    });

    it('keeps no room for a QR Code when the room has no join code', () => {
      const built = scene(state(), { join: null });
      expect(tagsOf(built, 'overlays')).not.toContain('qr:lobby');
      expect(textsOf(built, 'overlays')).not.toContain('Scan to play');
    });

    it('speaks the room locale', () => {
      const texts = textsOf(
        scene(state({ roles: { fire: null, water: null } }), { locale: 'pt-BR' }),
        'overlays',
      );
      expect(texts).toContain('Fase 2: Segura firme');
      expect(texts).toContain(catalogs['pt-BR']['firewater.lobby.waitingForPlayer']);
    });
  });

  describe('playing', () => {
    const live = () =>
      playing({
        clockMs: 134_400,
        characters: {
          fire: { ...state().characters.fire, x: 10 * SUBTILE, y: 12 * SUBTILE, gems: 1 },
          water: { ...state().characters.water, hearts: 2 },
        },
      });

    it('draws the characters where the state has them', () => {
      const fire = tagged(scene(live()), 'characters', 'character:fire');
      expect(fire?.kind).toBe('group');
      const body = fire?.kind === 'group' ? fire.children[1] : undefined;
      expect(body).toMatchObject({ kind: 'group', x: 10 + BODY_W / 2 });
    });

    it('shows the timer with the time left, and each player with hearts and gems', () => {
      const built = scene(live());
      const texts = textsOf(built, 'hud');
      expect(texts).toEqual(expect.arrayContaining(['2:15', 'Ana', 'Bia', '1/2', '0/1']));
      const tags = tagsOf(built, 'hud');
      expect(tags.filter((tag) => tag === 'heart:full')).toHaveLength(5);
      expect(tags.filter((tag) => tag === 'heart:empty')).toHaveLength(1);
      expect(tags).toEqual(
        expect.arrayContaining(['hud:timer', 'hud:panel:fire', 'hud:panel:water']),
      );
    });

    it('keeps the player panels clear of the creator screen buttons in the top corners', () => {
      // On a 1280 px-wide screen a tile is 40 px; the back and full-screen buttons reach 46 px from each side.
      const px = 1280 / GRID_W;
      const built = scene(live());
      const frame = (element: 'fire' | 'water') => {
        const panel = tagged(built, 'hud', `hud:panel:${element}`);
        const first = panel?.kind === 'group' ? panel.children[0] : undefined;
        return first ? boundsOf(first) : null;
      };
      expect((frame('fire')?.x0 ?? 0) * px).toBeGreaterThan(46);
      expect((GRID_W - (frame('water')?.x1 ?? GRID_W)) * px).toBeGreaterThan(46);
    });

    it('keeps the small QR Code frame in the corner during play', () => {
      expect(tagsOf(scene(live()), 'hud')).toContain('qr:mini');
      expect(tagsOf(scene(live(), { miniQr: false }), 'hud')).not.toContain('qr:mini');
    });

    it('flashes "Go!" right after the countdown, then nothing', () => {
      expect(textsOf(scene(playing({ countdownEndTick: null }), {}), 'overlays')).toEqual([]);
      const view = viewOf(playing(), 2990);
      const t = createTestTranslator('en-GB', catalogs);
      const go = buildScene(STATICS, {
        view,
        timeMs: 0,
        effects: [],
        kit: { t: (key, params) => t(key, params), locale: 'en-GB', levels: BUILT_IN_LEVELS },
        maxHearts: 3,
        join: null,
        miniQr: false,
      });
      expect(textsOf(go, 'overlays')).toEqual(['Go!']);
    });

    it('does not draw a dead character', () => {
      const built = scene(
        playing({
          characters: {
            ...state().characters,
            water: { ...state().characters.water, alive: false, respawnSteps: 60 },
          },
        }),
      );
      expect(tagsOf(built, 'characters')).toContain('character:fire');
      expect(tagsOf(built, 'characters')).not.toContain('character:water');
    });

    it('opens a door and shows each door its gem count', () => {
      const built = scene(
        playing({
          characters: { ...state().characters, fire: { ...state().characters.fire, gems: 2 } },
          gems: [true, false, true],
          doorsOpen: { fire: true, water: false },
        }),
      );
      const tags = tagsOf(built, 'doors');
      expect(tags).toContain('door:fire:open');
      expect(tags).toContain('door:water:closed');
      const counts = layer(built, 'doors').filter((shape) => shape.tag?.startsWith('door-count:'));
      expect(counts.map((shape) => (shape.kind === 'text' ? shape.text : ''))).toEqual([
        '2/2',
        '0/1',
      ]);
    });

    it('draws each pool as a run of its liquid', () => {
      expect(tagsOf(scene(playing()), 'pools')).toEqual([
        'pool:lava:6-9:16',
        'pool:water:11-14:16',
        'pool:acid:16-19:16',
      ]);
    });

    it('draws a one-way platform as a thin slab at the top of its cell, clear of a head below it', () => {
      // The level's one-way run covers x 20–23 on row 10. A character standing two rows lower, on ground at y 12, has
      // its head 0.8 tile below the top of the cell: nothing drawn for the platform may reach that far down.
      const head = 12 - BODY_H;
      const built = scene(playing());
      expect(tagged(built, 'tiles', 'one-way')).toMatchObject({ kind: 'rect', y: 10 });
      const drawn = layer(built, 'tiles').flatMap((shape) => {
        const box = boundsOf(shape);
        return box && box.x1 > 20 && box.x0 < 24 && box.y0 >= 10 && box.y0 < 11 ? [box] : [];
      });
      expect(drawn.length).toBeGreaterThan(0);
      for (const box of drawn) expect(box.y1).toBeLessThan(head);
    });

    it('draws movers where the state has them, with arrows on them for the way they travel', () => {
      // Both devices are off, so both movers are on their way back to `from`, which lies below them.
      const built = scene(
        playing({
          movers: [
            [8 * SUBTILE, 8 * SUBTILE],
            [23 * SUBTILE, 10 * SUBTILE],
          ],
        }),
      );
      const lift = tagged(built, 'movers', 'mover:0:platform');
      const gate = tagged(built, 'movers', 'mover:1:gate');
      expect(lift).toMatchObject({ x: 8, y: 8 });
      expect(gate).toMatchObject({ x: 23, y: 10 });
      // Nothing else in the layer: the scenery carries no path for them.
      expect(tagsOf(built, 'movers')).toEqual([
        'mover:0:platform',
        'mover-arrow:0:up:dim',
        'mover-arrow:0:down:lit',
        'mover-arrow:0:up:dim',
        'mover-arrow:0:down:lit',
        'mover:1:gate',
        'mover-arrow:1:up:dim',
        'mover-arrow:1:down:lit',
      ]);
      for (const [box, [w, h]] of [
        [lift, [3, 1]],
        [gate, [1, 3]],
      ] as const) {
        const arrows = box?.kind === 'group' ? box.children.filter(isArrow) : [];
        expect(arrows.length).toBeGreaterThan(0);
        for (const arrow of arrows) {
          const bounds = boundsOf(arrow);
          expect(bounds).not.toBeNull();
          expect(bounds?.x0).toBeGreaterThanOrEqual(0);
          expect(bounds?.y0).toBeGreaterThanOrEqual(0);
          expect(bounds?.x1).toBeLessThanOrEqual(w);
          expect(bounds?.y1).toBeLessThanOrEqual(h);
        }
      }
    });

    it('lights the arrow toward `to` while a device drives the mover, and none once it rests', () => {
      const lit = (built: Scene) =>
        tagsOf(built, 'movers').filter(
          (tag) => tag.startsWith('mover-arrow:') && tag.endsWith(':lit'),
        );
      const lift = [8 * SUBTILE, 8 * SUBTILE] as [number, number];
      const gate = [23 * SUBTILE, 12 * SUBTILE] as [number, number];
      expect(lit(scene(playing({ devices: [true, false], movers: [lift, gate] })))).toEqual([
        'mover-arrow:0:up:lit',
        'mover-arrow:0:up:lit',
      ]);
      // At `to` with the lever on, and at `from` with the button up: neither moves.
      const arrived = [8 * SUBTILE, 6 * SUBTILE] as [number, number];
      expect(lit(scene(playing({ devices: [true, false], movers: [arrived, gate] })))).toEqual([]);
      expect(lit(scene(state()))).toEqual([]);
    });

    it('points the arrows of a sideways mover left and right', () => {
      const level = testLevel({
        devices: [{ id: 'button', kind: 'button', at: [5, 15] }],
        movers: [
          {
            id: 'ferry',
            kind: 'platform',
            size: [3, 1],
            from: [10, 12],
            to: [20, 12],
            speed: 2,
            triggeredBy: ['button'],
          },
        ],
      });
      const tags = flatten(moverShapes(level, [[15, 12]], [true])).flatMap((shape) =>
        shape.tag?.startsWith('mover-arrow:') ? [shape.tag] : [],
      );
      expect(tags).toEqual(['mover-arrow:0:left:dim', 'mover-arrow:0:right:lit']);
    });

    it('draws a gate exactly like a platform of the same size', () => {
      const mover = (id: string, kind: Level['movers'][number]['kind']) => ({
        id,
        kind,
        size: [1, 2] as [number, number],
        from: [10, 8] as [number, number],
        to: [10, 4] as [number, number],
        speed: 2,
        triggeredBy: ['lever'],
      });
      const level = testLevel({
        devices: [{ id: 'lever', kind: 'lever', at: [2, 15] }],
        movers: [mover('lift', 'platform'), mover('gate', 'gate')],
      });
      const boxes = moverShapes(
        level,
        [
          [10, 6],
          [10, 6],
        ],
        [true],
      ).filter((shape) => shape.tag?.startsWith('mover:'));
      expect(boxes.map((shape) => shape.tag)).toEqual(['mover:0:platform', 'mover:1:gate']);
      // Only the tags differ, since they name each mover.
      const [platform, gate] = boxes.map(untagged);
      expect(gate).toEqual(platform);
    });

    it('stripes a mover in the colours of the levers and buttons that drive it', () => {
      const level = testLevel({
        devices: [
          { id: 'lever', kind: 'lever', at: [2, 15] },
          { id: 'button', kind: 'button', at: [5, 15] },
          { id: 'other', kind: 'lever', at: [8, 15] },
        ],
        movers: [
          {
            id: 'ferry',
            kind: 'platform',
            size: [3, 1],
            from: [10, 12],
            to: [20, 12],
            speed: 2,
            triggeredBy: ['lever', 'button'],
          },
        ],
      });
      const fills = new Set<string>();
      const collect = (shape: Shape): void => {
        // The stripes are the box's only paths besides its arrows.
        if (shape.kind === 'path' && !isArrow(shape) && typeof shape.fill === 'string') {
          fills.add(shape.fill);
        }
        if (shape.kind === 'group') shape.children.forEach(collect);
      };
      moverShapes(level, [[10, 12]], [false, false, false])
        .filter((shape) => shape.tag === 'mover:0:platform')
        .forEach(collect);
      expect(fills).toEqual(new Set([linkColor(0), linkColor(1)]));
    });

    it('shows levers and buttons in their state', () => {
      expect(tagsOf(scene(playing()), 'devices')).toEqual(['lever:0:off', 'button:1:up']);
      expect(tagsOf(scene(playing({ devices: [true, true] })), 'devices')).toEqual([
        'lever:0:on',
        'button:1:pressed',
      ]);
    });

    it('hides collected gems', () => {
      const tags = tagsOf(scene(playing({ gems: [true, false, false] })), 'gems');
      expect(tags).toEqual(['gem:1:water', 'gem:2:fire']);
    });
  });

  it('counts down 3-2-1 from the countdown end tick', () => {
    const at = (tick: number) =>
      textsOf(
        scene(state({ phase: 'countdown', attempt: 1, tick, countdownEndTick: 280 })),
        'overlays',
      );
    expect(at(100)).toEqual(['3', 'Get ready!']);
    expect(at(200)).toEqual(['2', 'Get ready!']);
    expect(at(250)).toEqual(['1', 'Get ready!']);
  });

  it('waits for the player who left while paused', () => {
    const texts = textsOf(
      scene(
        playing({
          phase: 'paused',
          waitingFor: 'p-bia',
          roles: { ...ROLES, water: { participantId: 'p-bia', nickname: 'Bia', online: false } },
        }),
      ),
      'overlays',
    );
    expect(texts).toEqual(expect.arrayContaining(['Paused', 'Waiting for Bia…']));
  });

  describe('summaries', () => {
    it('cleared: the time (rounded down) and the hearts each player has left', () => {
      const built = scene(
        playing({
          phase: 'cleared',
          outcome: { result: 'cleared', reason: null, timeMs: 83_999 },
          characters: {
            fire: state().characters.fire,
            water: { ...state().characters.water, hearts: 1 },
          },
        }),
      );
      const texts = textsOf(built, 'overlays');
      expect(texts).toEqual(
        expect.arrayContaining([
          'Level cleared!',
          'Level 2: Hold On',
          'Time: 1:23',
          'Ana',
          '3 hearts left',
          'Bia',
          '1 heart left',
          'Waiting for the host to start the next level',
        ]),
      );
    });

    it('failed: the reason and the time played', () => {
      const hearts = textsOf(
        scene(
          playing({
            phase: 'failed',
            outcome: { result: 'failed', reason: 'hearts', timeMs: 42_500 },
          }),
        ),
        'overlays',
      );
      expect(hearts).toEqual(
        expect.arrayContaining(['Level failed', 'Out of hearts', 'Time played: 0:42']),
      );
      const time = textsOf(
        scene(
          playing({
            phase: 'failed',
            outcome: { result: 'failed', reason: 'time', timeMs: 180_000 },
          }),
        ),
        'overlays',
      );
      expect(time).toEqual(expect.arrayContaining(["Time's up", 'Time played: 3:00']));
    });

    it('finished: each level time and the total, every level cleared', () => {
      const built = scene(
        playing({
          phase: 'finished',
          outcome: { result: 'cleared', reason: null, timeMs: 254_000 },
          clears: [
            { levelIndex: 2, timeMs: 101_000 },
            { levelIndex: 0, timeMs: 61_200 },
            { levelIndex: 4, timeMs: 150_500 },
            { levelIndex: 9, timeMs: 254_000 },
            { levelIndex: 1, timeMs: 83_400 },
            { levelIndex: 7, timeMs: 176_000 },
            { levelIndex: 3, timeMs: 95_000 },
            { levelIndex: 5, timeMs: 112_000 },
            { levelIndex: 8, timeMs: 121_000 },
            { levelIndex: 6, timeMs: 98_000 },
          ],
        }),
      );
      const texts = textsOf(built, 'overlays');
      expect(texts).toEqual(
        expect.arrayContaining([
          'You cleared every level!',
          'Final summary',
          'Level 1: First Steps',
          '1:01',
          'Level 2: Hold On',
          '1:23',
          'Level 3: The Crossing',
          '1:41',
          'Level 4: Up and Over',
          '1:35',
          'Level 5: Together',
          '2:30',
          'Level 6: Airlock',
          '1:52',
          'Level 7: Counterweight',
          '1:38',
          'Level 8: The Ferries',
          '2:56',
          'Level 9: Relay',
          '2:01',
          'Level 10: Grand Finale',
          '4:14',
          'Total time: 20:52',
          'Thanks for playing!',
        ]),
      );
      expect(tagsOf(built, 'overlays').filter((tag) => tag.startsWith('summary:clear:'))).toEqual([
        'summary:clear:0',
        'summary:clear:1',
        'summary:clear:2',
        'summary:clear:3',
        'summary:clear:4',
        'summary:clear:5',
        'summary:clear:6',
        'summary:clear:7',
        'summary:clear:8',
        'summary:clear:9',
      ]);
    });

    it('in pt-BR', () => {
      const texts = textsOf(
        scene(
          playing({ phase: 'cleared', outcome: { result: 'cleared', reason: null, timeMs: 1000 } }),
          {
            locale: 'pt-BR',
          },
        ),
        'overlays',
      );
      const pt = catalogs['pt-BR'];
      expect(texts).toEqual(
        expect.arrayContaining([
          pt['firewater.summary.clearedTitle'],
          pt['firewater.summary.levelTime'].replace('{time}', '0:01'),
        ]),
      );
    });
  });

  describe('effects', () => {
    const effects: SceneEffect[] = [
      { kind: 'death', element: 'water', cause: 'lava', startMs: 4900, seed: 1 },
      { kind: 'gem', element: 'fire', gemIndex: 2, startMs: 4800, seed: 2 },
      { kind: 'door', element: 'fire', startMs: 4700, seed: 3 },
      { kind: 'lever', deviceIndex: 0, on: true, startMs: 4950, seed: 4 },
    ];

    it('draws each effect while it runs', () => {
      const built = scene(playing({ devices: [true, false] }), { effects });
      expect(tagsOf(built, 'effects').filter((tag) => tag.startsWith('effect:'))).toEqual([
        'effect:death',
        'effect:gem',
        'effect:door',
        'effect:lever',
      ]);
      // The sparkle is where the gem was.
      expect(tagged(built, 'effects', 'effect:gem')).toMatchObject({ x: 17.5, y: 12.5 });
    });

    it('draws nothing before an effect starts or after it ends', () => {
      expect(layer(scene(playing(), { effects, timeMs: 4000 }), 'effects')).toEqual([]);
      expect(layer(scene(playing(), { effects, timeMs: 9000 }), 'effects')).toEqual([]);
    });
  });

  it('draws the HUD and overlays even for a level the screen does not know', () => {
    const t = createTestTranslator('en-GB', catalogs);
    const built = buildScene(null, {
      view: viewOf(state()),
      timeMs: 0,
      effects: [],
      kit: { t: (key, params) => t(key, params), locale: 'en-GB', levels: BUILT_IN_LEVELS },
      maxHearts: 3,
      join: JOIN,
      miniQr: false,
    });
    expect(layer(built, 'characters')).toEqual([]);
    expect(textsOf(built, 'overlays')).toContain('Level 2: Hold On');
  });
});
