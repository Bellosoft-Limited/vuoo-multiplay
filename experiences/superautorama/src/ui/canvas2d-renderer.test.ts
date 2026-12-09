// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildTrack } from '../rules/track.js';
import { TRACK_PRESETS } from '../rules/tracks/index.js';
import { createCanvas2dRenderer } from './canvas2d-renderer.js';
import { buildScene, buildStaticScene, SHADOWS } from './scene.js';

/** A 2D context that records the method calls it receives and accepts any property. */
function recordingContext() {
  const calls: string[] = [];
  const target: Record<string, unknown> = {};
  const ctx = new Proxy(target, {
    get(object, key: string) {
      if (key in object) return object[key];
      // Where the drawing goes is checked from the arguments of these two.
      return (...args: unknown[]) => {
        calls.push(key === 'setTransform' || key === 'rect' ? `${key}(${args.join(',')})` : key);
      };
    },
    set(object, key: string, value) {
      if (key.startsWith('shadow')) calls.push(`${key}=${String(value)}`);
      object[key] = value;
      return true;
    },
  });
  return { ctx, calls };
}

describe('canvas 2D renderer', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  const track = buildTrack(TRACK_PRESETS.classic, 3);
  const statics = buildStaticScene(track);
  const scene = () =>
    buildScene(statics, {
      cars: [
        {
          lane: 0,
          s: 100,
          status: 'run',
          warn: true,
          offElapsedMs: null,
          offSpeed: 0,
          penaltyLeftMs: 0,
        },
      ],
      timeMs: 0,
      lights: { red: 1, green: false },
    });

  it('skips drawing where there is no 2D context', () => {
    const renderer = createCanvas2dRenderer(document);
    renderer.mount(document.body);
    expect(() => {
      renderer.draw(scene());
    }).not.toThrow();
    renderer.destroy();
    expect(document.querySelector('canvas')).toBeNull();
  });

  it('draws every layer, caching the static ones until the size changes', () => {
    const contexts: ReturnType<typeof recordingContext>[] = [];
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => {
      const recording = recordingContext();
      contexts.push(recording);
      return recording.ctx as unknown as CanvasRenderingContext2D;
    });
    const host = document.createElement('div');
    Object.defineProperty(host, 'clientWidth', { value: 800 });
    Object.defineProperty(host, 'clientHeight', { value: 600 });
    document.body.append(host);
    const renderer = createCanvas2dRenderer(document);
    renderer.mount(host);
    renderer.draw(scene());
    // The visible canvas plus one bitmap per run of static layers (grass+track, bridges+scenery).
    expect(contexts).toHaveLength(3);
    const [main, firstRun] = contexts;
    expect(main?.calls).toContain('drawImage');
    expect(main?.calls).toContain('clip');
    expect(firstRun?.calls).toContain('stroke');
    expect(firstRun?.calls).toContain('setLineDash');
    const strokes = firstRun?.calls.filter((call) => call === 'stroke').length ?? 0;

    renderer.draw(scene());
    expect(contexts).toHaveLength(3);
    expect(firstRun?.calls.filter((call) => call === 'stroke').length).toBe(strokes);

    renderer.resize();
    renderer.draw(scene());
    expect(contexts).toHaveLength(3);
    renderer.destroy();
  });

  it("fits the scene's view instead of the whole space, and clips to it", () => {
    const contexts: ReturnType<typeof recordingContext>[] = [];
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => {
      const recording = recordingContext();
      contexts.push(recording);
      return recording.ctx as unknown as CanvasRenderingContext2D;
    });
    const host = document.createElement('div');
    Object.defineProperty(host, 'clientWidth', { value: 800 });
    Object.defineProperty(host, 'clientHeight', { value: 450 });
    document.body.append(host);
    const renderer = createCanvas2dRenderer(document);
    renderer.mount(host);
    // 2000 × 1125 virtual px from x = -200: 0.4 device px each, the space's origin 80 px in.
    renderer.draw({ ...scene(), view: { x: -200, y: 0, width: 2000, height: 1125 } });
    const [main, firstRun] = contexts;
    expect(main?.calls).toContain('rect(0,0,800,450)');
    expect(main?.calls).toContain('setTransform(0.4,0,0,0.4,80,0)');
    expect(firstRun?.calls).toContain('setTransform(0.4,0,0,0.4,80,0)');
    // Another view redraws the static layers at the new place.
    renderer.draw({ ...scene(), view: { x: 0, y: 0, width: 2000, height: 1125 } });
    expect(
      contexts
        .slice(1)
        .some((recording) => recording.calls.includes('setTransform(0.4,0,0,0.4,0,0)')),
    ).toBe(true);
    renderer.destroy();
  });

  it('scales shadow blur and offset to device pixels and resets them after each shape', () => {
    const contexts: ReturnType<typeof recordingContext>[] = [];
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => {
      const recording = recordingContext();
      contexts.push(recording);
      return recording.ctx as unknown as CanvasRenderingContext2D;
    });
    vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(2);
    const host = document.createElement('div');
    Object.defineProperty(host, 'clientWidth', { value: 400 });
    Object.defineProperty(host, 'clientHeight', { value: 225 });
    document.body.append(host);
    const renderer = createCanvas2dRenderer(document);
    renderer.mount(host);
    renderer.draw(scene());
    const [main, firstRun] = contexts;
    // 400 × 225 CSS px at 2×: 800 × 450 device px, half a device px per virtual px.
    const scale = 0.5;
    expect(firstRun?.calls).toContain(`shadowBlur=${String(SHADOWS.track.blur * scale)}`);
    expect(firstRun?.calls).toContain(`shadowOffsetY=${String(SHADOWS.track.dy * scale)}`);
    expect(main?.calls).toContain(`shadowBlur=${String(SHADOWS.car.blur * scale)}`);
    for (const recording of [main, firstRun]) {
      const sets = recording?.calls.filter((call) => call.startsWith('shadowBlur=')) ?? [];
      expect(sets.length % 2).toBe(0);
      expect(sets.at(-1)).toBe('shadowBlur=0');
    }
    renderer.destroy();
  });
});
