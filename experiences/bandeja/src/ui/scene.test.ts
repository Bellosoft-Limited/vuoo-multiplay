import { describe, expect, it } from 'vitest';

import { PANEL_SPACE } from '../contracts.js';
import type { PanelSpec } from '../rules/panel.js';
import { BALL_R, BAR_MIN, SPAWN_GRACE_TICKS } from '../rules/physics.js';
import {
  buildScene,
  COLORS,
  graceLeft,
  litHole,
  scoredHoles,
  type Scene,
  type SceneInput,
  type Shape,
} from './scene.js';
import { SIDE_COLORS } from './sides.js';

const PANEL: PanelSpec = {
  holeRadius: 30,
  holes: [
    [200, 400],
    [800, 500],
    [500, 1150],
    [300, 800],
  ],
  targets: [0, 1, 2],
};

function input(overrides: Partial<SceneInput> = {}): SceneInput {
  return {
    panel: PANEL,
    openSides: false,
    phase: 'playing',
    bar: { left: BAR_MIN, right: BAR_MIN },
    atLimit: false,
    ball: null,
    tick: 100,
    target: 0,
    score: 0,
    lowerBar: false,
    timeMs: 0,
    targetLabel: 'Target',
    holeNumbers: ['1', '2', '3', '4'],
    ...overrides,
  };
}

/** Every shape, groups opened. */
function flat(scene: Scene): Shape[] {
  const out: Shape[] = [];
  const walk = (shapes: readonly Shape[]) => {
    for (const shape of shapes) {
      out.push(shape);
      if (shape.kind === 'group') walk(shape.children);
    }
  };
  walk(scene.shapes);
  return out;
}

const circlesAt = (scene: Scene, x: number, y: number) =>
  flat(scene).filter((shape) => shape.kind === 'circle' && shape.x === x && shape.y === y);

describe('bandeja scene', () => {
  it('is the panel space, flipped so the panel y grows upwards', () => {
    const scene = buildScene(input());
    expect([scene.width, scene.height]).toEqual([PANEL_SPACE.width, PANEL_SPACE.height]);
    // Hole 3 is a trap at y 800: drawn at canvas y 400.
    const [trap] = circlesAt(scene, 300, PANEL_SPACE.height - 800);
    expect(trap).toMatchObject({ kind: 'circle', r: 30, fill: COLORS.hole });
  });

  it('lights only the current target, with its label, and checks the scored ones', () => {
    const scene = buildScene(input({ target: 1, score: 1 }));
    const scored = circlesAt(scene, 200, PANEL_SPACE.height - 400);
    expect(scored.some((shape) => shape.kind === 'circle' && shape.fill === COLORS.scored)).toBe(
      true,
    );
    const lit = circlesAt(scene, 800, PANEL_SPACE.height - 500);
    expect(lit.some((shape) => shape.kind === 'circle' && shape.fill === COLORS.litFill)).toBe(
      true,
    );
    const label = flat(scene).find((shape) => shape.kind === 'text' && shape.text === 'Target');
    expect(label).toMatchObject({ x: 800 });
    // Above the hole: a smaller canvas y.
    expect(label?.kind === 'text' && label.y < PANEL_SPACE.height - 500).toBe(true);
  });

  it('puts the label under a target near the top', () => {
    const scene = buildScene(input({ target: 2, score: 2 }));
    const label = flat(scene).find((shape) => shape.kind === 'text' && shape.text === 'Target');
    expect(label?.kind === 'text' && label.y > PANEL_SPACE.height - 1150).toBe(true);
  });

  it('lights nothing before "go", after the match or once every target is scored', () => {
    expect(litHole(PANEL, 'countdown', 0, 0)).toBeNull();
    expect(litHole(PANEL, 'lobby', 0, 0)).toBeNull();
    expect(litHole(PANEL, 'results', 1, 1)).toBeNull();
    expect(litHole(PANEL, 'playing', 2, 3)).toBeNull();
    expect(litHole(PANEL, 'paused', 1, 1)).toBe(1);
    expect(scoredHoles(PANEL, 'results', 2)).toEqual([0, 1]);
    expect(scoredHoles(PANEL, 'countdown', 2)).toEqual([]);
    const scene = buildScene(input({ phase: 'lobby' }));
    expect(flat(scene).some((shape) => shape.kind === 'text' && shape.text === 'Target')).toBe(
      false,
    );
  });

  it('writes its number in every open hole, and a check in the scored ones instead', () => {
    const numbers = (scene: Scene) =>
      flat(scene).flatMap((shape) =>
        shape.kind === 'text' && shape.text !== 'Target'
          ? [{ text: shape.text, x: shape.x, y: shape.y }]
          : [],
      );
    expect(numbers(buildScene(input({ phase: 'lobby' })))).toEqual([
      { text: '1', x: 200, y: PANEL_SPACE.height - 400 },
      { text: '2', x: 800, y: PANEL_SPACE.height - 500 },
      { text: '3', x: 500, y: PANEL_SPACE.height - 1150 },
      { text: '4', x: 300, y: PANEL_SPACE.height - 800 },
    ]);
    // Hole 0 scored: no number; hole 1 is lit and keeps its number.
    expect(numbers(buildScene(input({ target: 1, score: 1 }))).map((entry) => entry.text)).toEqual([
      '3',
      '4',
      '2',
    ]);
  });

  it('draws the bar between the two ends, in the warning colour at the tilt limit, with a handle per side', () => {
    const scene = buildScene(input({ bar: { left: 300, right: 600 } }));
    const bar = flat(scene).find(
      (shape) => shape.kind === 'polyline' && shape.stroke?.color === COLORS.bar,
    );
    expect(bar).toMatchObject({
      points: [0, PANEL_SPACE.height - 300, PANEL_SPACE.width, PANEL_SPACE.height - 600],
    });
    const handles = flat(scene).filter((shape) => shape.kind === 'polyline' && shape.closed);
    expect(handles.map((shape) => shape.kind === 'polyline' && shape.fill)).toEqual([
      SIDE_COLORS.left.fill,
      SIDE_COLORS.right.fill,
    ]);
    const limit = buildScene(input({ bar: { left: 300, right: 600 }, atLimit: true }));
    expect(
      flat(limit).some(
        (shape) => shape.kind === 'polyline' && shape.stroke?.color === COLORS.barAtLimit,
      ),
    ).toBe(true);
  });

  it('draws walls, or dashed danger edges with open sides', () => {
    const walls = flat(buildScene(input())).filter(
      (shape) => shape.kind === 'rect' && shape.fill === COLORS.wall,
    );
    expect(walls).toHaveLength(2);
    const open = flat(buildScene(input({ openSides: true })));
    expect(open.some((shape) => shape.kind === 'rect' && shape.fill === COLORS.wall)).toBe(false);
    expect(
      open.filter((shape) => shape.kind === 'polyline' && shape.stroke?.color === COLORS.openEdge),
    ).toHaveLength(2);
  });

  it('marks the bottom zone while a lost ball waits', () => {
    const scene = buildScene(input({ lowerBar: true }));
    expect(
      flat(scene).some((shape) => shape.kind === 'rect' && shape.fill === COLORS.bottomZone),
    ).toBe(true);
  });

  it('draws an ordinary ball without a ring', () => {
    const scene = buildScene(input({ ball: { x: 500, y: 200, graceEndTick: null } }));
    const ball = circlesAt(scene, 500, PANEL_SPACE.height - 200);
    expect(ball[0]).toMatchObject({ r: BALL_R, fill: COLORS.ball });
    expect(
      flat(scene).some((shape) => shape.kind === 'circle' && shape.stroke?.color === COLORS.grace),
    ).toBe(false);
  });

  it('blinks a protected ball, with a ring that closes as its protection runs out', () => {
    const end = 100 + SPAWN_GRACE_TICKS;
    const ball = { x: 500, y: 200, graceEndTick: end };
    expect(graceLeft(ball, 100)).toBe(1);
    expect(graceLeft(ball, 100 + SPAWN_GRACE_TICKS / 2)).toBe(0.5);
    expect(graceLeft(ball, end)).toBeNull();

    const ringOf = (tick: number, timeMs = 0) => {
      const scene = buildScene(input({ ball, tick, timeMs }));
      const ring = flat(scene).find(
        (shape) => shape.kind === 'circle' && shape.stroke?.color === COLORS.grace,
      );
      const group = flat(scene).find((shape) => shape.kind === 'group');
      return {
        r: ring?.kind === 'circle' ? ring.r : null,
        alpha: group?.kind === 'group' ? group.alpha : null,
      };
    };
    const early = ringOf(100);
    const late = ringOf(end - 10);
    expect(early.r).not.toBeNull();
    expect(late.r ?? 0).toBeLessThan(early.r ?? 0);
    expect(ringOf(100, 0).alpha).toBe(1);
    expect(ringOf(100, 200).alpha).toBeLessThan(1);
    expect(ringOf(end).r).toBeNull();
  });
});
