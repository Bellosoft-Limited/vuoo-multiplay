import { describe, expect, it } from 'vitest';

import { TRACK_PRESET_NAMES, TRACK_SPACE } from '../contracts.js';
import { buildTrack, poseAt, type TrackSpec } from '../rules/track.js';
import { TRACK_PRESETS } from '../rules/tracks/index.js';
import { laneColor } from './colors.js';
import {
  arcDistance,
  BRIDGE_SHADOW,
  COLORS,
  SHADOWS,
  buildScene,
  buildStaticScene,
  countdownLights,
  FLY_OFF_MS,
  resolveCar,
  type GroupShape,
  type Layer,
  type PolylineShape,
  type SceneCar,
  type Shape,
} from './scene.js';

/** A figure eight (a lemniscate) that crosses itself once, at right angles, in the middle of the space. */
const FIGURE_EIGHT: TrackSpec = {
  points: Array.from({ length: 16 }, (_, i) => {
    const t = (i / 16) * Math.PI * 2;
    const d = 1 + Math.sin(t) ** 2;
    return [800 + (640 * Math.cos(t)) / d, 450 + (960 * Math.sin(t) * Math.cos(t)) / d] as const;
  }),
};

const car = (lane: number, s: number, extra: Partial<SceneCar> = {}): SceneCar => ({
  lane,
  s,
  status: 'run',
  warn: false,
  offElapsedMs: null,
  offSpeed: 0,
  penaltyLeftMs: 0,
  ...extra,
});

const layer = (layers: readonly Layer[], name: Layer['name']) => {
  const found = layers.find((entry) => entry.name === name);
  if (!found) throw new Error(`no ${name} layer`);
  return found;
};

/** The body group of each car in a layer (the one with a fill in a lane colour). */
function carBodies(shapes: readonly Shape[]): GroupShape[] {
  const fills = new Set([0, 1, 2, 3, 4].map((lane) => laneColor(lane).fill));
  return shapes.filter(
    (shape): shape is GroupShape =>
      shape.kind === 'group' &&
      shape.children.some((child) => child.kind === 'rect' && fills.has(child.fill ?? '')),
  );
}

describe('static scene', () => {
  const track = buildTrack(TRACK_PRESETS.classic, 5);
  const statics = buildStaticScene(track);

  it('is deterministic: the same track gives the same scenery on every screen', () => {
    expect(buildStaticScene(buildTrack(TRACK_PRESETS.classic, 5))).toEqual(statics);
  });

  it('changes the scenery when the track changes', () => {
    const other = buildStaticScene(buildTrack(FIGURE_EIGHT, 5));
    expect(other.scenery.shapes).not.toEqual(statics.scenery.shapes);
  });

  it('keeps trees and tufts off the asphalt and inside the space', () => {
    const clear = (x: number, y: number) =>
      Math.min(...track.samples.map((sample) => Math.hypot(sample.x - x, sample.y - y)));
    const trees = statics.scenery.shapes.filter(
      (shape): shape is GroupShape =>
        shape.kind === 'group' &&
        shape.children.some((child) => child.kind === 'circle' && child.fill === COLORS.tree),
    );
    expect(trees.length).toBeGreaterThan(5);
    for (const tree of trees) {
      expect(clear(tree.x, tree.y)).toBeGreaterThan(track.halfWidth);
      expect(tree.x).toBeGreaterThanOrEqual(0);
      expect(tree.x).toBeLessThanOrEqual(TRACK_SPACE.width);
      expect(tree.y).toBeGreaterThanOrEqual(0);
      expect(tree.y).toBeLessThanOrEqual(TRACK_SPACE.height);
    }
    for (const tuft of statics.grass.shapes.filter((shape) => shape.kind === 'circle')) {
      expect(clear(tuft.x, tuft.y)).toBeGreaterThan(track.halfWidth);
    }
  });

  it('casts soft shadows: the track from its border, trees and tyres from their bodies', () => {
    const casters = statics.road.shapes.filter(
      (shape) => shape.kind === 'polyline' && shape.shadow,
    );
    expect(casters).toHaveLength(1);
    expect(casters[0]).toMatchObject({ stroke: { color: COLORS.border }, shadow: SHADOWS.track });
    const sceneryCasters = statics.scenery.shapes.flatMap((shape) =>
      shape.kind === 'group' ? shape.children.filter((child) => 'shadow' in child) : [],
    );
    expect(sceneryCasters.length).toBeGreaterThan(5);
    // No hard, separately drawn shadow shapes are left.
    const colours = JSON.stringify([statics.road, statics.scenery]);
    expect(colours).not.toContain('rgba(0,0,0,0.16)');
  });

  it('drops the bridge shadow on the road below, further than the track shadow, and not on its approaches', () => {
    expect(BRIDGE_SHADOW.dy).toBeGreaterThan(SHADOWS.track.dy);
    const shapes = buildStaticScene(buildTrack(FIGURE_EIGHT, 5)).bridges.shapes;
    const bands = shapes.filter(
      (shape): shape is PolylineShape =>
        shape.kind === 'polyline' && shape.fill === BRIDGE_SHADOW.color,
    );
    const deck = shapes.findIndex(
      (shape) => shape.kind === 'polyline' && shape.stroke?.color === COLORS.border,
    );
    expect(bands).toHaveLength(BRIDGE_SHADOW.bands);
    // Drawn before the deck, which covers the part under itself.
    for (const band of bands) expect(shapes.indexOf(band)).toBeLessThan(deck);
    const [outer] = bands;
    const inner = bands.at(-1);
    if (!outer || !inner) throw new Error('no bridge shadow');
    const point = (band: PolylineShape, i: number) => [
      band.points[i] ?? 0,
      band.points[i + 1] ?? 0,
    ];
    // At the deck ends, where it meets the ground, every band sits exactly under the deck: nothing spills over.
    const last = outer.points.length - 2;
    for (const i of [0, last]) {
      const [ox = 0, oy = 0] = point(outer, i);
      const [ix = 0, iy = 0] = point(inner, i);
      expect(Math.hypot(ox - ix, oy - iy)).toBeLessThan(1e-6);
    }
    // Over the road below, the outer band reaches the full offset along the light.
    const middle = Math.round(outer.points.length / 8) * 2;
    const [ox = 0, oy = 0] = point(outer, middle);
    const [ix = 0, iy = 0] = point(inner, middle);
    const reach = 1 - 1 / BRIDGE_SHADOW.bands;
    expect(ox - ix).toBeCloseTo(BRIDGE_SHADOW.dx * reach);
    expect(oy - iy).toBeCloseTo(BRIDGE_SHADOW.dy * reach);
  });

  it('keeps kerb stripes the same length on the inside and the outside of a hairpin', () => {
    const road = buildStaticScene(buildTrack(TRACK_PRESETS.hairpins, 5)).road.shapes;
    const stripes = road.filter((shape) => shape.kind === 'polyline' && shape.fill === COLORS.kerb);
    expect(stripes.length).toBeGreaterThan(10);
    const pathLength = (points: readonly number[]) => {
      let total = 0;
      for (let i = 2; i < points.length; i += 2) {
        total += Math.hypot(
          (points[i] ?? 0) - (points[i - 2] ?? 0),
          (points[i + 1] ?? 0) - (points[i - 1] ?? 0),
        );
      }
      return total;
    };
    for (const stripe of stripes) {
      if (stripe.kind !== 'polyline') continue;
      // Near edge, then far edge reversed: the band's middle length is their mean.
      const half = stripe.points.length / 2;
      const middle =
        (pathLength(stripe.points.slice(0, half)) + pathLength(stripe.points.slice(half))) / 2;
      expect(middle).toBeGreaterThan(10);
      expect(middle).toBeLessThan(18);
    }
  });

  it('marks the track layers static, so a renderer can cache them', () => {
    expect(
      [statics.grass, statics.road, statics.bridges, statics.scenery].map((l) => l.static),
    ).toEqual([true, true, true, true]);
  });

  it('has no bridge on a track that does not cross itself, and one on a figure eight', () => {
    expect(statics.bridges.shapes).toHaveLength(0);
    const eight = buildTrack(FIGURE_EIGHT, 5);
    expect(eight.crossings).toHaveLength(1);
    expect(buildStaticScene(eight).bridges.shapes.length).toBeGreaterThan(0);
  });

  it('puts the countdown lights on free grass on every preset, never over the asphalt', () => {
    for (const name of TRACK_PRESET_NAMES) {
      const preset = buildTrack(TRACK_PRESETS[name], 5);
      const at = buildStaticScene(preset).lightsAt;
      if (!at) continue;
      for (let fx = -0.5; fx <= 0.5001; fx += 0.05) {
        for (let fy = -0.5; fy <= 0.5001; fy += 0.125) {
          const px = at.x + fx * 256;
          const py = at.y + fy * 88;
          const clear = Math.min(
            ...preset.samples.map((sample) => Math.hypot(sample.x - px, sample.y - py)),
          );
          // Asphalt (halfWidth) plus the 6 px white border.
          expect(clear, name).toBeGreaterThan(preset.halfWidth + 6);
        }
      }
    }
    expect(statics.lightsAt).not.toBeNull();
  });
});

describe('scene', () => {
  const track = buildTrack(TRACK_PRESETS.classic, 5);
  const statics = buildStaticScene(track);

  it('draws the layers in order and reuses the static ones by identity', () => {
    const scene = buildScene(statics, { cars: [], timeMs: 0, lights: null });
    expect(scene.layers.map((entry) => entry.name)).toEqual([
      'grass',
      'track',
      'carsUnder',
      'bridges',
      'scenery',
      'cars',
      'overlays',
    ]);
    expect(layer(scene.layers, 'track')).toBe(statics.road);
    expect(scene.width).toBe(1600);
    expect(scene.height).toBe(900);
  });

  it('places a running car on its lane, in its colour, facing the direction of travel', () => {
    const scene = buildScene(statics, { cars: [car(1, 500)], timeMs: 0, lights: null });
    const [body] = carBodies(layer(scene.layers, 'cars').shapes);
    const pose = poseAt(track, 500, 1);
    expect(body?.x).toBeCloseTo(pose.x);
    expect(body?.y).toBeCloseTo(pose.y);
    expect(body?.angle).toBeCloseTo(pose.heading);
    expect(body?.children[0]).toMatchObject({ fill: laneColor(1).fill, shadow: SHADOWS.car });
  });

  it('wraps a total distance onto the lap', () => {
    const a = resolveCar(track, car(0, 200), 0);
    const b = resolveCar(track, car(0, 200 + 3 * track.length), 0);
    expect(b.x).toBeCloseTo(a.x);
    expect(b.y).toBeCloseTo(a.y);
  });

  it('wobbles a warned car and leaves tyre marks behind it', () => {
    const calm = buildScene(statics, { cars: [car(0, 800)], timeMs: 40, lights: null });
    const warned = buildScene(statics, {
      cars: [car(0, 800, { warn: true })],
      timeMs: 40,
      lights: null,
    });
    const calmShapes = layer(calm.layers, 'cars').shapes;
    const warnedShapes = layer(warned.layers, 'cars').shapes;
    expect(warnedShapes.filter((shape) => shape.kind === 'polyline')).toHaveLength(2);
    expect(calmShapes.filter((shape) => shape.kind === 'polyline')).toHaveLength(0);
    expect(carBodies(warnedShapes)[0]?.angle).not.toBeCloseTo(carBodies(calmShapes)[0]?.angle ?? 0);
  });

  it('flies a deslotted car off along the tangent, then leaves it beside the track', () => {
    const s = 900;
    const pose = poseAt(track, s, 2);
    const at = (ms: number) =>
      resolveCar(track, car(2, s, { status: 'off', offElapsedMs: ms, offSpeed: 400 }), 0);
    const start = at(0);
    expect(start.x).toBeCloseTo(pose.x);
    expect(start.y).toBeCloseTo(pose.y);
    const half = at(FLY_OFF_MS / 2);
    const along =
      (half.x - pose.x) * Math.cos(pose.heading) + (half.y - pose.y) * Math.sin(pose.heading);
    const across =
      -(half.x - pose.x) * Math.sin(pose.heading) + (half.y - pose.y) * Math.cos(pose.heading);
    expect(along).toBeGreaterThan(20);
    expect(Math.abs(across)).toBeLessThan(1e-6);
    const landed = at(FLY_OFF_MS);
    expect(at(FLY_OFF_MS + 1500)).toEqual(landed);
    expect(Math.hypot(landed.x - pose.x, landed.y - pose.y)).toBeGreaterThan(
      Math.hypot(half.x - pose.x, half.y - pose.y),
    );
  });

  it('draws a car on the under pass below the bridge and one on the bridge above it', () => {
    const eight = buildTrack(FIGURE_EIGHT, 5);
    const crossing = eight.crossings[0];
    if (!crossing) throw new Error('no crossing');
    const scene = buildScene(buildStaticScene(eight), {
      cars: [car(0, crossing.sUnder), car(1, crossing.sOver), car(2, crossing.sOver + 400)],
      timeMs: 0,
      lights: null,
    });
    const names = scene.layers.map((entry) => entry.name);
    expect(names.indexOf('carsUnder')).toBeLessThan(names.indexOf('bridges'));
    expect(names.indexOf('bridges')).toBeLessThan(names.indexOf('cars'));
    const under = carBodies(layer(scene.layers, 'carsUnder').shapes);
    const over = carBodies(layer(scene.layers, 'cars').shapes);
    expect(under).toHaveLength(1);
    expect(under[0]?.children[0]).toMatchObject({ fill: laneColor(0).fill });
    expect(over).toHaveLength(2);
    expect(Math.abs(arcDistance(eight, crossing.sOver + 400, crossing.sUnder))).toBeGreaterThan(
      100,
    );
  });

  describe('power-ups', () => {
    /** The groups of a layer whose first child is a filled polyline in banana yellow. */
    const bananas = (shapes: readonly Shape[]) =>
      shapes.filter(
        (shape): shape is GroupShape =>
          shape.kind === 'group' &&
          shape.children[0]?.kind === 'polyline' &&
          shape.children[0].fill === COLORS.banana,
      );
    const circles = (shapes: readonly Shape[], fill: string) =>
      shapes.filter((shape) => shape.kind === 'circle' && shape.fill === fill);

    it('lays a banana across its lane, facing the direction of travel', () => {
      const scene = buildScene(statics, {
        cars: [],
        timeMs: 0,
        lights: null,
        bananas: [{ lane: 2, s: 700 + track.length }],
      });
      const [banana] = bananas(layer(scene.layers, 'cars').shapes);
      const pose = poseAt(track, 700, 2);
      expect(banana?.x).toBeCloseTo(pose.x);
      expect(banana?.y).toBeCloseTo(pose.y);
      expect(banana?.angle).toBeCloseTo(pose.heading);
    });

    it('puts a banana on the under pass below the bridge', () => {
      const eight = buildTrack(FIGURE_EIGHT, 5);
      const crossing = eight.crossings[0];
      if (!crossing) throw new Error('no crossing');
      const scene = buildScene(buildStaticScene(eight), {
        cars: [],
        timeMs: 0,
        lights: null,
        bananas: [{ lane: 0, s: crossing.sUnder }],
      });
      expect(bananas(layer(scene.layers, 'carsUnder').shapes)).toHaveLength(1);
      expect(bananas(layer(scene.layers, 'cars').shapes)).toHaveLength(0);
    });

    it('rings a shielded car and gives a boosted one a glow and a trail, on the track only', () => {
      const plain = layer(
        buildScene(statics, { cars: [car(0, 800)], timeMs: 0, lights: null }).layers,
        'cars',
      );
      const both = layer(
        buildScene(statics, {
          cars: [car(0, 800, { shielded: true, boosted: true })],
          timeMs: 0,
          lights: null,
        }).layers,
        'cars',
      );
      expect(circles(plain.shapes, COLORS.shieldFill)).toHaveLength(0);
      expect(circles(both.shapes, COLORS.shieldFill)).toHaveLength(1);
      expect(circles(both.shapes, COLORS.boostGlow)).toHaveLength(1);
      expect(
        both.shapes.filter(
          (shape) => shape.kind === 'polyline' && shape.stroke?.color === COLORS.boostTrail,
        ),
      ).toHaveLength(1);
      // Effects are drawn below the car body.
      const body = both.shapes.indexOf(carBodies(both.shapes)[0] as Shape);
      expect(body).toBe(both.shapes.length - 1);

      const off = layer(
        buildScene(statics, {
          cars: [car(0, 800, { shielded: true, boosted: true, status: 'off', offElapsedMs: 10 })],
          timeMs: 0,
          lights: null,
        }).layers,
        'cars',
      );
      expect(circles(off.shapes, COLORS.shieldFill)).toHaveLength(0);
    });
  });

  it('dims a DNF car', () => {
    expect(resolveCar(track, car(0, 100, { status: 'dnf' }), 0).alpha).toBeLessThan(1);
  });

  it('leaves the lights to the HUD when there is no free grass for them', () => {
    const scene = buildScene(
      { ...statics, lightsAt: null },
      { cars: [], timeMs: 0, lights: { red: 3, green: false } },
    );
    expect(layer(scene.layers, 'overlays').shapes).toHaveLength(0);
  });

  it('draws the countdown lights only when asked', () => {
    const without = buildScene(statics, { cars: [], timeMs: 0, lights: null });
    const lit = buildScene(statics, { cars: [], timeMs: 0, lights: { red: 2, green: false } });
    expect(layer(without.layers, 'overlays').shapes).toHaveLength(0);
    expect(layer(lit.layers, 'overlays').shapes).toHaveLength(1);
  });
});

describe('countdown lights', () => {
  it('lights one red light per second, then all green for a second after go', () => {
    expect(countdownLights(null, 0, 60)).toBeNull();
    expect(countdownLights(180, 0, 60)).toEqual({ red: 1, green: false });
    expect(countdownLights(180, 61, 60)).toEqual({ red: 2, green: false });
    expect(countdownLights(180, 121, 60)).toEqual({ red: 3, green: false });
    expect(countdownLights(180, 180, 60)).toEqual({ red: 3, green: true });
    expect(countdownLights(180, 240, 60)).toBeNull();
  });
});
