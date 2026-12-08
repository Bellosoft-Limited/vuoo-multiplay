import { describe, expect, it } from 'vitest';

import { PANEL_SPACE } from '../contracts.js';
import type { PanelSpec } from '../rules/panel.js';
import { BALL_R, BAR_MIN, MOVER_SPEED, SPAWN_GRACE_TICKS, STEP_DT } from '../rules/physics.js';
import {
  buildScene,
  COLORS,
  effectProgress,
  FALL_MS,
  FRAME,
  graceLeft,
  litHole,
  POP_MS,
  SCENE_SIZE,
  scoredHoles,
  type Scene,
  type SceneEffect,
  type SceneInput,
  type Shape,
  WELLS,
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
    speed: 1,
    elapsedTicks: 0,
    target: 0,
    lowerBar: false,
    lostCause: null,
    lostHole: null,
    effects: [],
    timeMs: 0,
    targetLabel: 'Target',
    holeNumbers: ['1', '2', '3', '4'],
    ...overrides,
  };
}

/** Every shape, groups opened. Shapes inside the panel keep their panel coordinates. */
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

/** The shapes of the frame, around the panel. */
const frameOf = (scene: Scene) => scene.shapes.filter((shape) => shape.kind !== 'group');

/** The colours a circle is filled with: its colour, or the stops of its gradient. */
const fillColors = (shape: Shape): string[] =>
  shape.kind !== 'circle' || shape.fill === undefined
    ? []
    : typeof shape.fill === 'string'
      ? [shape.fill]
      : shape.fill.stops.map(([, color]) => color);

/** Whether a hole at (x, y) is drawn with these colours. */
const filledWith = (scene: Scene, x: number, y: number, color: string) =>
  circlesAt(scene, x, y).some((shape) => fillColors(shape).includes(color));

const circlesAt = (scene: Scene, x: number, y: number) =>
  flat(scene).filter((shape) => shape.kind === 'circle' && shape.x === x && shape.y === y);

describe('bandeja scene', () => {
  it('is the panel space inside its frame, flipped so the panel y grows upwards', () => {
    const scene = buildScene(input());
    expect([scene.width, scene.height]).toEqual([SCENE_SIZE.width, SCENE_SIZE.height]);
    expect(SCENE_SIZE.width).toBe(PANEL_SPACE.width + 2 * FRAME);
    const panel = scene.shapes.find((shape) => shape.kind === 'group');
    expect(panel).toMatchObject({ dx: FRAME, dy: FRAME });
    // Hole 3 is a trap at y 800: drawn at canvas y 400, a dark well inside a raised rim.
    const circles = circlesAt(scene, 300, PANEL_SPACE.height - 800);
    expect(circles.map((shape) => (shape.kind === 'circle' ? shape.r : 0))).toEqual([36, 30]);
    expect(filledWith(scene, 300, PANEL_SPACE.height - 800, WELLS.open.deep)).toBe(true);
  });

  it('lights only the current target, with its label, and checks the scored ones', () => {
    const scene = buildScene(input({ target: 1 }));
    expect(filledWith(scene, 200, PANEL_SPACE.height - 400, COLORS.scored)).toBe(true);
    expect(filledWith(scene, 800, PANEL_SPACE.height - 500, WELLS.lit.deep)).toBe(true);
    const label = flat(scene).find((shape) => shape.kind === 'text' && shape.text === 'Target');
    expect(label).toMatchObject({ x: 800 });
    // Above the hole: a smaller canvas y.
    expect(label?.kind === 'text' && label.y < PANEL_SPACE.height - 500).toBe(true);
  });

  it('puts the label under a target near the top', () => {
    const scene = buildScene(input({ target: 2 }));
    const label = flat(scene).find((shape) => shape.kind === 'text' && shape.text === 'Target');
    expect(label?.kind === 'text' && label.y > PANEL_SPACE.height - 1150).toBe(true);
  });

  it('lights nothing before "go", after the match or once every target is scored', () => {
    expect(litHole(PANEL, 'countdown', 0)).toBeNull();
    expect(litHole(PANEL, 'lobby', 0)).toBeNull();
    expect(litHole(PANEL, 'results', 1)).toBeNull();
    expect(litHole(PANEL, 'playing', 3)).toBeNull();
    expect(litHole(PANEL, 'paused', 1)).toBe(1);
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
    expect(numbers(buildScene(input({ target: 1 }))).map((entry) => entry.text)).toEqual([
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

  it('frames the panel with walls on the sides; with open sides only the top and bottom rails, and danger edges', () => {
    const walls = (scene: Scene) =>
      frameOf(scene).flatMap((shape) =>
        shape.kind === 'rect' && shape.fill === COLORS.wall ? [shape] : [],
      );
    // Closed: one piece around the whole panel.
    expect(walls(buildScene(input()))).toEqual([
      expect.objectContaining({ x: 0, y: 0, w: SCENE_SIZE.width, h: SCENE_SIZE.height }),
    ]);
    expect(
      flat(buildScene(input())).some(
        (shape) => shape.kind === 'polyline' && shape.stroke?.color === COLORS.openEdge,
      ),
    ).toBe(false);
    // Open: nothing on the sides.
    const open = buildScene(input({ openSides: true }));
    expect(walls(open)).toEqual([
      expect.objectContaining({ x: 0, y: 0, w: SCENE_SIZE.width, h: FRAME }),
      expect.objectContaining({
        x: 0,
        y: SCENE_SIZE.height - FRAME,
        w: SCENE_SIZE.width,
        h: FRAME,
      }),
    ]);
    expect(
      flat(open).filter(
        (shape) => shape.kind === 'polyline' && shape.stroke?.color === COLORS.openEdge,
      ),
    ).toHaveLength(2);
  });

  it('rings the trap that took the ball in red while the bar comes down', () => {
    const trapRings = (scene: Scene) =>
      circlesAt(scene, 300, PANEL_SPACE.height - 800).filter(
        (shape) => shape.kind === 'circle' && shape.stroke?.color === COLORS.trap,
      );
    const lost = buildScene(input({ lowerBar: true, lostCause: 'hole', lostHole: 3 }));
    expect(trapRings(lost)).toHaveLength(1);
    expect(filledWith(lost, 300, PANEL_SPACE.height - 800, WELLS.trap.deep)).toBe(true);
    const number = flat(lost).find((shape) => shape.kind === 'text' && shape.text === '4');
    expect(number).toMatchObject({ color: WELLS.trap.number });
    // Once a new ball is in play, it is an ordinary hole again.
    expect(
      trapRings(buildScene(input({ lowerBar: false, lostCause: 'hole', lostHole: 3 }))),
    ).toHaveLength(0);
  });

  it('a lost ball slides into the trap and shrinks away, standing in for the ball meanwhile', () => {
    const fall: SceneEffect = {
      kind: 'fall',
      to: { x: 300, y: 800 },
      from: { x: 340, y: 790 },
      blast: false,
      startMs: 1000,
    };
    const ballsAt = (timeMs: number) =>
      flat(
        buildScene(
          input({ effects: [fall], timeMs, ball: { x: 500, y: 100, graceEndTick: null } }),
        ),
      )
        .filter((shape) => shape.kind === 'circle' && shape.fill === COLORS.ball)
        .map((shape) => (shape.kind === 'circle' ? shape : null));
    // Before it starts the live ball is drawn; while it runs only the falling one.
    expect(ballsAt(900)[0]).toMatchObject({ x: 500, r: BALL_R });
    const early = ballsAt(1000)[0];
    expect(early).toMatchObject({ x: 340, r: BALL_R });
    const late = ballsAt(1000 + FALL_MS * 0.9)[0];
    expect(late?.x).toBeCloseTo(300);
    expect(late?.r ?? BALL_R).toBeLessThan(BALL_R / 2);
    expect(effectProgress(fall, 1000 + FALL_MS)).toBeNull();
    expect(ballsAt(1000 + FALL_MS)[0]).toMatchObject({ x: 500 });
  });

  it('a lost ball off a side drops out past it', () => {
    const drop: SceneEffect = {
      kind: 'fall',
      to: null,
      from: { x: -5, y: 300 },
      blast: false,
      startMs: 0,
    };
    const ball = flat(buildScene(input({ openSides: true, effects: [drop], timeMs: 300 }))).find(
      (shape) => shape.kind === 'circle' && shape.fill === COLORS.ball,
    );
    expect(ball?.kind === 'circle' && ball.x < -5 && ball.y > PANEL_SPACE.height - 300).toBe(true);
  });

  it('a point pops its text above the scored hole, rising and fading', () => {
    const score: SceneEffect = { kind: 'score', hole: 0, text: '+1', startMs: 0 };
    const pop = (timeMs: number) => {
      const scene = buildScene(input({ target: 1, effects: [score], timeMs }));
      const group = scene.shapes
        .flatMap((shape) => (shape.kind === 'group' ? shape.children : []))
        .find(
          (shape) =>
            shape.kind === 'group' &&
            shape.children.some((child) => child.kind === 'text' && child.text === '+1'),
        );
      const text = flat(scene).find((shape) => shape.kind === 'text' && shape.text === '+1');
      return {
        y: text?.kind === 'text' ? text.y : null,
        alpha: group?.kind === 'group' ? group.alpha : null,
        x: text?.kind === 'text' ? text.x : null,
      };
    };
    const start = pop(50);
    const end = pop(POP_MS * 0.9);
    expect(start.x).toBe(200);
    // Above the hole (smaller canvas y), higher and fainter as it goes.
    expect(start.y ?? 0).toBeLessThan(PANEL_SPACE.height - 400);
    expect(end.y ?? 0).toBeLessThan(start.y ?? 0);
    expect(end.alpha ?? 1).toBeLessThan(start.alpha ?? 0);
    expect(pop(POP_MS).y).toBeNull();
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
      const group = flat(scene).find(
        (shape) =>
          shape.kind === 'group' &&
          shape.children.some((child) => child.kind === 'circle' && child.fill === COLORS.ball),
      );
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

describe('obstacles', () => {
  const OBSTACLES: PanelSpec = {
    ...PANEL,
    bombs: [[600, 700]],
    barriers: [[450, 500, 700]],
    movers: [[1000, 200, 800]],
  };
  const H = PANEL_SPACE.height;

  it('draws a bomb as a hot well with a bomb in it, without a number', () => {
    const scene = buildScene(input({ panel: OBSTACLES }));
    expect(filledWith(scene, 600, H - 700, WELLS.bomb.deep)).toBe(true);
    expect(filledWith(scene, 600, H - 700 + 30 * 0.55 * 0.1, COLORS.bombBody)).toBe(true);
    const atBomb = flat(scene).flatMap((shape) =>
      shape.kind === 'text' && shape.x === 600 ? [shape.text] : [],
    );
    expect(atBomb.every((text) => text === '')).toBe(true);
  });

  it('draws a barrier as a rail between its ends', () => {
    const rail = flat(buildScene(input({ panel: OBSTACLES }))).find(
      (shape) => shape.kind === 'rect' && shape.fill === COLORS.barrier,
    );
    expect(rail).toMatchObject({ x: 442, y: H - 700, w: 16, h: 200 });
  });

  it('draws a moving hole where the match time puts it, on its track', () => {
    const at = (elapsedTicks: number, speed = 1) =>
      flat(buildScene(input({ panel: OBSTACLES, elapsedTicks, speed }))).find(
        (shape) => shape.kind === 'circle' && fillColors(shape).includes(WELLS.mover.deep),
      );
    expect(at(0)).toMatchObject({ x: 200, y: H - 1000 });
    const ticks = 300 / (MOVER_SPEED * STEP_DT);
    expect(at(ticks)).toMatchObject({ x: 500 });
    expect(at(ticks / 2, 2)).toMatchObject({ x: 500 });
    const track = flat(buildScene(input({ panel: OBSTACLES }))).find(
      (shape) =>
        shape.kind === 'polyline' && shape.stroke?.color === COLORS.moverTrack && shape.stroke.dash,
    );
    expect(track).toMatchObject({ points: [200, H - 1000, 800, H - 1000] });
  });

  it('rings the bomb or the moving hole that took the ball while the bar comes down', () => {
    const rings = (overrides: Partial<SceneInput>) =>
      flat(buildScene(input({ panel: OBSTACLES, lowerBar: true, ...overrides }))).filter(
        (shape) => shape.kind === 'circle' && shape.stroke?.color === COLORS.trap,
      );
    expect(rings({ lostCause: 'bomb', lostHole: 0 })).toMatchObject([{ x: 600, y: H - 700 }]);
    expect(rings({ lostCause: 'mover', lostHole: 0 })).toMatchObject([{ x: 200, y: H - 1000 }]);
    expect(rings({ lostCause: 'side', lostHole: null })).toEqual([]);
  });

  it('a bomb goes off where the ball fell, and the point it took rises in red', () => {
    const effects: SceneEffect[] = [
      { kind: 'fall', to: { x: 600, y: 700 }, from: { x: 560, y: 690 }, blast: true, startMs: 0 },
      { kind: 'penalty', at: { x: 600, y: 700 }, text: '−1', startMs: 0 },
    ];
    const shapes = flat(buildScene(input({ panel: OBSTACLES, effects, timeMs: 100 })));
    expect(
      shapes.some((shape) => shape.kind === 'circle' && shape.stroke?.color === COLORS.blast),
    ).toBe(true);
    expect(shapes.find((shape) => shape.kind === 'text' && shape.text === '−1')).toMatchObject({
      color: COLORS.penalty,
      x: 600,
    });
  });
});
