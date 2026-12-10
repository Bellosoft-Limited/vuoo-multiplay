import { describe, expect, it } from 'vitest';

import type { Device, Mover } from '../contracts.js';
import { linkColor } from './art-world.js';
import { TOOLS, type Tool } from './level-editor-model.js';
import type { Scene, Shape } from './scene.js';
import { deviceIconScene, expandIconScene, moverIconScene, toolIconScene } from './tool-icons.js';

function flatten(shapes: readonly Shape[]): Shape[] {
  return shapes.flatMap((shape) =>
    shape.kind === 'group' ? [shape, ...flatten(shape.children)] : [shape],
  );
}

const shapesOf = (scene: Scene) => flatten(scene.layers.flatMap((layer) => layer.shapes));
const tagsOf = (tool: Tool) =>
  shapesOf(toolIconScene(tool)).flatMap((shape) => (shape.tag === undefined ? [] : [shape.tag]));
const fillsOf = (scene: Scene) =>
  shapesOf(scene).flatMap((shape) =>
    'fill' in shape && typeof shape.fill === 'string' ? [shape.fill] : [],
  );

/** The tag of the piece each icon draws, from the big screen's own art. */
const PIECE: Readonly<Record<Tool, string>> = {
  wall: 'solid',
  oneWay: 'one-way',
  lava: 'pool:lava:',
  water: 'pool:water:',
  acid: 'pool:acid:',
  fireSpawn: 'character:fire',
  waterSpawn: 'character:water',
  fireDoor: 'door:fire:open',
  waterDoor: 'door:water:open',
  fireGem: 'gem:0:fire',
  waterGem: 'gem:0:water',
  lever: 'lever:0:off',
  button: 'button:0:up',
  platform: 'mover:0:platform',
  gate: 'mover:0:gate',
  select: 'icon:select',
  remove: 'icon:remove',
};

describe('tool icons', () => {
  it.each(TOOLS)('%s: a square scene of its piece, drawn once and kept', (tool) => {
    const scene = toolIconScene(tool);
    expect(scene.width).toBe(scene.height);
    expect(scene.layers).toHaveLength(1);
    expect(scene.layers[0]?.static).toBe(true);
    const tags = tagsOf(tool);
    expect(tags).toContain(`tool-icon:${tool}`);
    expect(tags.some((tag) => tag.startsWith(PIECE[tool]))).toBe(true);
  });

  it('draws only its own piece: no character, door, other pool or other gem', () => {
    const others = (tool: Tool) =>
      Object.entries(PIECE).flatMap(([other, tag]) => (other === tool ? [] : [tag]));
    for (const tool of TOOLS) {
      const tags = tagsOf(tool);
      // A wall stands on the ground, like the pools and pieces do: `solid` is in many icons.
      for (const tag of others(tool).filter((other) => other !== 'solid')) {
        expect(
          tags.some((found) => found.startsWith(tag)),
          `${tool} draws ${tag}`,
        ).toBe(false);
      }
    }
  });

  it('draws Enlarge as four corners pointing out, and Back to the form as the same corners pointing in', () => {
    const tags = (scene: Scene) => shapesOf(scene).flatMap((shape) => shape.tag ?? []);
    /** The brackets: each a path from the end of one arm, through its corner, to the end of the other. */
    const brackets = (scene: Scene, tag: string) => {
      const icon = shapesOf(scene).find((shape) => shape.tag === tag);
      return icon?.kind === 'group'
        ? icon.children.flatMap((shape) => (shape.kind === 'path' ? [shape.commands] : []))
        : [];
    };
    const out = expandIconScene(false);
    const back = expandIconScene(true);
    expect(out.width).toBe(out.height);
    expect(tags(out)).toContain('tool-icon:expand');
    expect(tags(back)).toContain('tool-icon:shrink');
    expect(brackets(out, 'icon:expand')).toHaveLength(4);
    expect(brackets(back, 'icon:shrink')).toHaveLength(4);
    // The top-left bracket: its corner is left of its arm's end when it points out, right of it when it points in.
    const [armOut, cornerOut] = brackets(out, 'icon:expand')[0] ?? [];
    const [armBack, cornerBack] = brackets(back, 'icon:shrink')[0] ?? [];
    expect(cornerOut?.[1]).toBeLessThan(Number(armOut?.[1]));
    expect(cornerBack?.[1]).toBeGreaterThan(Number(armBack?.[1]));
  });

  it('keeps only the background bricks inside its frame', () => {
    const scene = toolIconScene('select');
    const [frame] = scene.layers[0]?.shapes ?? [];
    expect(frame?.kind).toBe('group');
    if (frame?.kind !== 'group') return;
    const [sky, ...bricks] = frame.children.filter((shape) => shape.kind === 'rect');
    expect(sky).toBeDefined();
    const box = { x: -frame.x, y: -frame.y, w: scene.width, h: scene.height };
    expect(bricks.length).toBeGreaterThan(0);
    for (const brick of bricks) {
      expect(brick.x < box.x + box.w && brick.x + brick.w > box.x).toBe(true);
      expect(brick.y < box.y + box.h && brick.y + brick.h > box.y).toBe(true);
    }
  });

  describe('a level’s own pieces, for the panel’s links', () => {
    const devices: Device[] = [
      { id: 'lever-1', kind: 'lever', at: [3, 15] },
      { id: 'button-1', kind: 'button', at: [9, 15] },
      { id: 'lever-2', kind: 'lever', at: [12, 15] },
    ];
    const mover = (kind: Mover['kind'], triggeredBy: string[]): Mover => ({
      id: `${kind}-1`,
      kind,
      size: [4, 1],
      from: [20, 10],
      to: [20, 4],
      speed: 2,
      triggeredBy,
    });

    it('draws a lever or button alone, in its own link colour', () => {
      for (const [index, kind] of [
        [0, 'lever'],
        [1, 'button'],
        [2, 'lever'],
      ] as const) {
        const scene = deviceIconScene({ devices }, index);
        const tags = shapesOf(scene).flatMap((shape) => (shape.tag ? [shape.tag] : []));
        expect(tags).toContain(`device-icon:${String(index)}`);
        expect(tags.filter((tag) => /^(lever|button):/.test(tag))).toEqual([
          `${kind}:${String(index)}:${kind === 'lever' ? 'off' : 'up'}`,
        ]);
        expect(fillsOf(scene)).toContain(linkColor(index));
      }
    });

    it('stripes a platform or gate in the colours of what moves it, and plain while nothing does', () => {
      const linked = moverIconScene(
        { devices, movers: [mover('gate', ['button-1', 'lever-2'])] },
        0,
      );
      expect(shapesOf(linked).some((shape) => shape.tag === 'mover:0:gate')).toBe(true);
      expect(fillsOf(linked)).toEqual(expect.arrayContaining([linkColor(1), linkColor(2)]));
      expect(fillsOf(linked)).not.toContain(linkColor(0));
      const alone = moverIconScene({ devices, movers: [mover('platform', [])] }, 0);
      expect(shapesOf(alone).some((shape) => shape.tag === 'mover:0:platform')).toBe(true);
      for (const index of [0, 1, 2]) expect(fillsOf(alone)).not.toContain(linkColor(index));
    });

    it('refuses a piece the level does not have', () => {
      expect(() => deviceIconScene({ devices }, 3)).toThrow(RangeError);
      expect(() => moverIconScene({ devices, movers: [] }, 0)).toThrow(RangeError);
    });
  });
});
