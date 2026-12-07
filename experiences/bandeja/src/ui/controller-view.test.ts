// @vitest-environment happy-dom
import type { ExperienceUiContext, ExperienceUiSnapshot } from '@vuoo/experience-sdk/client';
import { createTestTranslator } from '@vuoo/experience-sdk/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { catalogs } from '../catalogs.js';
import type { BandejaPrivateState, BandejaPublicState } from '../contracts.js';
import { mountBandejaController } from './controller-view.js';

type Context = ExperienceUiContext<BandejaPublicState, BandejaPrivateState>;

function harness(privateState: BandejaPrivateState | null, phase: BandejaPublicState['phase']) {
  const snapshot = {
    instanceStatus: 'RUNNING',
    connection: 'connected',
    participants: [],
    publicState: { phase } as BandejaPublicState,
    privateState,
  } as ExperienceUiSnapshot<BandejaPublicState, BandejaPrivateState>;
  const context: Context = {
    role: 'controller',
    experienceKey: 'vuoo.bandeja',
    locale: 'en-GB',
    t: createTestTranslator('en-GB', catalogs),
    configuration: {},
    viewer: { participantId: 'p-ana', isHost: false },
    getSnapshot: () => snapshot,
    subscribe: () => () => undefined,
    onEvent: () => () => undefined,
    sendCommand: vi.fn<ExperienceUiContext['sendCommand']>(() => Promise.resolve({ ok: true })),
  };
  return context;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('bandeja phone screen', () => {
  it('shows the player their side and the match phase from the server state', () => {
    const unmount = mountBandejaController(
      document.body,
      harness({ side: 'right', phase: 'paused', matchId: 1, ready: false }, 'paused'),
    );
    expect(document.body.textContent).toContain('You are on the right');
    expect(document.body.textContent).toContain('Waiting for partner');
    unmount();
    expect(document.body.children).toHaveLength(0);
  });

  it('tells a participant without a seat that both ends are taken', () => {
    mountBandejaController(document.body, harness(null, 'lobby'));
    expect(document.body.textContent).toContain('Both ends of the bar are taken');
  });
});
