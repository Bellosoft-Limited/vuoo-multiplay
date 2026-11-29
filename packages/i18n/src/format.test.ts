import { describe, expect, it } from 'vitest';

import {
  formatDate,
  formatDateTime,
  formatDuration,
  formatNumber,
  formatPercent,
} from './index.js';

describe('formatting helpers', () => {
  it('formats numbers with the locale separators', () => {
    expect(formatNumber('en-GB', 1234567.891, { maximumFractionDigits: 1 })).toBe('1,234,567.9');
    expect(formatNumber('pt-BR', 1234567.891, { maximumFractionDigits: 1 })).toBe('1.234.567,9');
  });

  it('formats percentages', () => {
    expect(formatPercent('en-GB', 0.256)).toBe('26%');
    expect(formatPercent('pt-BR', 0.256, 1)).toBe('25,6%');
  });

  it('formats dates with the locale order and month names', () => {
    const date = new Date(Date.UTC(2026, 10, 28, 15, 30));
    expect(formatDate('en-GB', date, { dateStyle: 'long', timeZone: 'UTC' })).toBe(
      '28 November 2026',
    );
    expect(formatDate('pt-BR', date, { dateStyle: 'long', timeZone: 'UTC' })).toBe(
      '28 de novembro de 2026',
    );
    expect(formatDateTime('en-GB', date, { timeStyle: 'short', timeZone: 'UTC' })).toBe('15:30');
  });

  it('formats durations with unit labels and omits zero units', () => {
    expect(formatDuration('en-GB', 125)).toMatch(/^2 mins? 5 secs?$/);
    expect(formatDuration('en-GB', 3600)).toMatch(/^1 hrs?$/);
    expect(formatDuration('en-GB', 0)).toMatch(/^0 secs?$/);
    expect(formatDuration('en-GB', -5)).toMatch(/^0 secs?$/);
    expect(formatDuration('pt-BR', 61.9)).toMatch(/^1 min 1 s/);
  });
});
