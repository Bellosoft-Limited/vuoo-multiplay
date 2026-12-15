import { describe, expect, it } from 'vitest';

import { DARK, LIGHT, PALETTE_CSS, type Theme } from './palette.js';

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((at) => {
    const value = parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (channels[0] ?? 0) + 0.7152 * (channels[1] ?? 0) + 0.0722 * (channels[2] ?? 0);
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

/** Text over a background (4.5:1) and non-text parts such as marks and borders (3:1). */
const TEXT_PAIRS: [string, string][] = [
  ['text', 'bg'],
  ['text', 'surface'],
  ['text', 'raised'],
  ['text', 'hover'],
  ['text', 'press'],
  ['textMuted', 'bg'],
  ['textMuted', 'surface'],
  ['x', 'cell'],
  ['o', 'cell'],
  ['x', 'line'],
  ['o', 'line'],
  ['x', 'surface'],
  ['o', 'surface'],
  ['onPrimary', 'primary'],
  ['danger', 'dangerSoft'],
  ['text', 'highlightSoft'],
  ['text', 'winSoft'],
  ['onSuccess', 'success'],
  ['onGold', 'gold'],
  ['onBanner', 'bannerX'],
  ['onBanner', 'bannerO'],
];
const UI_PAIRS: [string, string][] = [
  ['borderStrong', 'bg'],
  ['highlight', 'surface'],
  ['stripeX', 'bg'],
  ['stripeO', 'bg'],
];

describe.each([
  ['light', LIGHT],
  ['dark', DARK],
] as [string, Theme][])('%s theme', (_name, theme) => {
  it.each(TEXT_PAIRS)('%s on %s reaches 4.5:1', (fg, bg) => {
    expect(contrast(theme[fg] ?? '', theme[bg] ?? '')).toBeGreaterThanOrEqual(4.5);
  });

  it.each(UI_PAIRS)('%s against %s reaches 3:1', (fg, bg) => {
    expect(contrast(theme[fg] ?? '', theme[bg] ?? '')).toBeGreaterThanOrEqual(3);
  });

  it('keeps the two teams distinguishable', () => {
    expect(theme['x']).not.toBe(theme['o']);
  });
});

describe('palette css', () => {
  it('has the same tokens in both themes and starts light', () => {
    expect(Object.keys(LIGHT).sort()).toEqual(Object.keys(DARK).sort());
    expect(PALETTE_CSS.indexOf('color-scheme: light')).toBeLessThan(
      PALETTE_CSS.indexOf('prefers-color-scheme: dark'),
    );
  });

  it('gives the tokens to the reaction feed too, which lives outside the screen root', () => {
    const light = PALETTE_CSS.slice(0, PALETTE_CSS.indexOf('@media (prefers-color-scheme: dark)'));
    const dark = PALETTE_CSS.slice(PALETTE_CSS.indexOf('@media (prefers-color-scheme: dark)'));
    expect(light).toContain('.vm-reaction-feed');
    expect(dark).toContain('.vm-reaction-feed');
  });
});
