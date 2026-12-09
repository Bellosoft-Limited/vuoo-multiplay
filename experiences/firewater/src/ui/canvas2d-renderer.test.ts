// @vitest-environment happy-dom
import { createTestTranslator } from '@vuoo/experience-sdk/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { catalogs } from '../catalogs.js';
import { levelTimeLimitMs } from '../rules/level.js';
import { BUILT_IN_LEVELS } from '../rules/levels/index.js';
import { builtInLevel, lobbyPublicState } from '../rules/test-support.js';
import { createCanvas2dRenderer } from './canvas2d-renderer.js';
import { viewOf } from './interpolation.js';
import { fitSpace } from './renderer.js';
import { buildScene, staticLayers } from './scene.js';

/** A 2D context that records the method calls it receives and accepts any property. */
function recordingContext() {
  const calls: string[] = [];
  const target: Record<string, unknown> = {};
  const ctx = new Proxy(target, {
    get(object, key: string) {
      if (key in object) return object[key];
      if (key === 'createLinearGradient' || key === 'createRadialGradient') {
        return () => ({ addColorStop: () => undefined });
      }
      return (...args: unknown[]) => {
        calls.push(key === 'fillText' ? `fillText:${String(args[0])}` : key);
      };
    },
    set(object, key: string, value) {
      if (key.startsWith('shadow') || key === 'font') calls.push(`${key}=${String(value)}`);
      object[key] = value;
      return true;
    },
  });
  return { ctx, calls };
}

const level = builtInLevel(0);
const statics = staticLayers(level);
const t = createTestTranslator('en-GB', catalogs);
const scene = () =>
  buildScene(statics, {
    view: viewOf(
      lobbyPublicState({ level, levelIndex: 0, hearts: 3, timeLimitMs: levelTimeLimitMs(level) }),
    ),
    timeMs: 1000,
    effects: [],
    kit: { t: (key, params) => t(key, params), locale: 'en-GB', levels: BUILT_IN_LEVELS },
    maxHearts: 3,
    join: { url: 'https://vuoo.test/j/ABC234', publicCode: 'ABC234' },
    miniQr: false,
  });

function sizedHost(width: number, height: number): HTMLElement {
  const host = document.createElement('div');
  Object.defineProperty(host, 'clientWidth', { value: width });
  Object.defineProperty(host, 'clientHeight', { value: height });
  document.body.append(host);
  return host;
}

describe('canvas 2D renderer', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('fits the 16:9 space in any host, letterboxed and centred', () => {
    expect(fitSpace(1920, 1080, 32, 18)).toEqual({ scale: 60, offsetX: 0, offsetY: 0 });
    expect(fitSpace(1920, 1200, 32, 18)).toEqual({ scale: 60, offsetX: 0, offsetY: 60 });
    expect(fitSpace(1000, 360, 32, 18)).toEqual({ scale: 20, offsetX: 180, offsetY: 0 });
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
    const renderer = createCanvas2dRenderer(document);
    renderer.mount(sizedHost(1280, 720));
    renderer.draw(scene());
    // The visible canvas plus one bitmap for the static run (background and tiles).
    expect(contexts).toHaveLength(2);
    const [main, statics] = contexts;
    expect(main?.calls).toContain('clip');
    expect(main?.calls).toContain('drawImage');
    expect(main?.calls).toContain('fillText:Level 1: First Steps');
    // Text is laid out large in a frame scaled down as much (64 × 0.8 tiles).
    expect(main?.calls).toContain(
      "font=800 51.2px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
    );
    const fills = statics?.calls.filter((call) => call === 'fill').length ?? 0;
    expect(fills).toBeGreaterThan(100);

    renderer.draw(scene());
    expect(contexts).toHaveLength(2);
    expect(statics?.calls.filter((call) => call === 'fill').length).toBe(fills);

    renderer.resize();
    renderer.draw(scene());
    expect(contexts).toHaveLength(2);
    renderer.destroy();
  });

  it('scales glows to device pixels and clears them after each shape', () => {
    const contexts: ReturnType<typeof recordingContext>[] = [];
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => {
      const recording = recordingContext();
      contexts.push(recording);
      return recording.ctx as unknown as CanvasRenderingContext2D;
    });
    vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(2);
    const renderer = createCanvas2dRenderer(document);
    // 640 × 360 CSS px at 2×: 1280 × 720 device px, 40 device px per tile.
    renderer.mount(sizedHost(640, 360));
    renderer.draw(scene());
    const [main] = contexts;
    const blurs = main?.calls.filter((call) => call.startsWith('shadowBlur=')) ?? [];
    expect(blurs.length).toBeGreaterThan(0);
    expect(blurs.length % 2).toBe(0);
    expect(blurs.at(-1)).toBe('shadowBlur=0');
    // The lobby card casts a 0.8-tile glow: 32 device pixels.
    expect(blurs).toContain('shadowBlur=32');
    renderer.destroy();
  });
});
