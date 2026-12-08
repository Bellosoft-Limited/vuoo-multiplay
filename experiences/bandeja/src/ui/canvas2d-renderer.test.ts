// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { BAR_MIN } from '../rules/physics.js';
import { PANEL_PRESETS } from '../rules/panels/index.js';
import { createCanvas2dRenderer } from './canvas2d-renderer.js';
import { buildScene } from './scene.js';

/** A 2D context that records the method calls it receives and accepts any property. */
function recordingContext() {
  const calls: string[] = [];
  const target: Record<string, unknown> = {};
  const ctx = new Proxy(target, {
    get(object, key: string) {
      if (key in object) return object[key];
      return (...args: unknown[]) => {
        calls.push(key === 'fillText' ? `fillText:${String(args[0])}` : key);
        if (key === 'measureText')
          return { actualBoundingBoxAscent: 10, actualBoundingBoxDescent: 0 };
        if (key === 'createRadialGradient')
          return { addColorStop: () => calls.push('addColorStop') };
        return undefined;
      };
    },
    set(object, key: string, value) {
      object[key] = value;
      return true;
    },
  });
  return { ctx, calls };
}

const scene = () =>
  buildScene({
    panel: PANEL_PRESETS.zigzag,
    openSides: false,
    phase: 'playing',
    bar: { left: BAR_MIN, right: BAR_MIN },
    atLimit: false,
    ball: { x: 500, y: 100, graceEndTick: 200 },
    speed: 1,
    tick: 100,
    elapsedTicks: 0,
    target: 0,
    lowerBar: false,
    lostCause: null,
    lostHole: null,
    effects: [{ kind: 'score', hole: 0, text: '+1', startMs: 0 }],
    timeMs: 0,
    targetLabel: 'Target',
    holeNumbers: ['1'],
  });

describe('bandeja canvas 2D renderer', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('draws every shape of the scene, clipped to the panel', () => {
    const { ctx, calls } = recordingContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      ctx as unknown as CanvasRenderingContext2D,
    );
    const host = document.createElement('div');
    document.body.append(host);
    const renderer = createCanvas2dRenderer(document);
    renderer.mount(host);
    renderer.draw(scene());
    expect(calls).toContain('clip');
    expect(calls).toContain('fillText:Target');
    // The panel sits inside its frame, and the "+1" is outlined to read over anything.
    expect(calls).toContain('translate');
    expect(calls).toContain('strokeText');
    expect(calls).toContain('fillText:+1');
    // The holes have depth: radial gradients.
    expect(calls).toContain('createRadialGradient');
    expect(calls).toContain('addColorStop');
    const holes = PANEL_PRESETS.zigzag.holes.length;
    expect(calls.filter((call) => call === 'arc').length).toBeGreaterThanOrEqual(holes + 3);
    expect(calls).toContain('save');
    expect(calls.filter((call) => call === 'save')).toHaveLength(
      calls.filter((call) => call === 'restore').length,
    );
    renderer.destroy();
    expect(host.querySelector('canvas')).toBeNull();
  });

  it('skips drawing without a 2D context', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => {
      throw new Error('no canvas');
    });
    const host = document.createElement('div');
    const renderer = createCanvas2dRenderer(document);
    renderer.mount(host);
    expect(() => {
      renderer.draw(scene());
    }).not.toThrow();
  });
});
