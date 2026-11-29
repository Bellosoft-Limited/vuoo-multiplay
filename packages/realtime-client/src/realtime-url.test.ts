import { describe, expect, it } from 'vitest';

import { realtimeUrl } from './realtime-url.js';

describe('realtimeUrl', () => {
  it('uses the same origin, with ws over http and wss over https, without a credential', () => {
    expect(realtimeUrl({ protocol: 'http:', host: 'localhost:5174' })).toBe(
      'ws://localhost:5174/realtime',
    );
    expect(realtimeUrl({ protocol: 'https:', host: 'tela.exemplo.com' })).toBe(
      'wss://tela.exemplo.com/realtime',
    );
  });

  it('accepts the address from VITE_REALTIME_URL', () => {
    expect(realtimeUrl({ protocol: 'https:', host: 'x' }, 'wss://api.exemplo.com/realtime')).toBe(
      'wss://api.exemplo.com/realtime',
    );
  });
});
