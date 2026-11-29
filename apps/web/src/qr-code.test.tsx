import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { displayUrl, formatPublicCode } from './pages/join-panel.js';
import { createQrMatrix, QrCode, qrPath, QUIET_ZONE_MODULES, type QrMatrix } from '@vuoo/ui';

// QR Code for the join URL.

const JOIN_URL = 'https://jogar.exemplo.com/?code=ABC234';

/** 7×7 finder pattern: dark border, light ring and dark centre. */
function hasFinder(matrix: QrMatrix, top: number, left: number): boolean {
  for (let i = 0; i < 7; i++) {
    const edge = [
      [top, left + i],
      [top + 6, left + i],
      [top + i, left],
      [top + i, left + 6],
    ] as const;
    if (!edge.every(([r, c]) => matrix.isDark(r, c))) return false;
  }
  return matrix.isDark(top + 3, left + 3) && !matrix.isDark(top + 1, left + 1);
}

describe('createQrMatrix', () => {
  it('generates a QR Code with the three finder patterns, deterministically', () => {
    const matrix = createQrMatrix(JOIN_URL);
    expect((matrix.size - 17) % 4).toBe(0);
    expect(hasFinder(matrix, 0, 0)).toBe(true);
    expect(hasFinder(matrix, 0, matrix.size - 7)).toBe(true);
    expect(hasFinder(matrix, matrix.size - 7, 0)).toBe(true);
    expect(qrPath(createQrMatrix(JOIN_URL))).toBe(qrPath(matrix));
  });

  it('URLs diferentes geram QR Codes diferentes', () => {
    expect(qrPath(createQrMatrix(JOIN_URL))).not.toBe(
      qrPath(createQrMatrix('https://jogar.exemplo.com/?code=XYZ789')),
    );
  });

  it('a room URL fits in a small version: large modules, readable from a distance', () => {
    expect(createQrMatrix(JOIN_URL).size).toBeLessThanOrEqual(33);
  });
});

describe('QrCode', () => {
  it('draws black on white, with a 4-module margin and an accessible label', () => {
    const side = createQrMatrix(JOIN_URL).size + QUIET_ZONE_MODULES * 2;
    const html = renderToStaticMarkup(<QrCode value={JOIN_URL} label="QR Code de entrada" />);
    expect(html).toContain(`viewBox="0 0 ${String(side)} ${String(side)}"`);
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="QR Code de entrada"');
    expect(html).toContain('fill="#ffffff"');
    expect(html).toContain('fill="#000000"');
    expect(html).toContain('shape-rendering="crispEdges"');
  });
});

describe('textos de entrada', () => {
  it('splits the code into two groups of three', () => {
    expect(formatPublicCode('ABC234')).toBe('ABC 234');
  });

  it('shows the URL without the scheme', () => {
    expect(displayUrl(JOIN_URL)).toBe('jogar.exemplo.com/?code=ABC234');
  });
});
