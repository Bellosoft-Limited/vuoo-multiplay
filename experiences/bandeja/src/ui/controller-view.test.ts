// @vitest-environment happy-dom
import type { ExperienceUiContext, ExperienceUiSnapshot } from '@vuoo/experience-sdk/client';
import { createTestTranslator } from '@vuoo/experience-sdk/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { catalogs } from '../catalogs.js';
import type { BandejaPrivateState, BandejaPublicState } from '../contracts.js';
import { mountBandejaController } from './controller-view.js';

type Context = ExperienceUiContext<BandejaPublicState, BandejaPrivateState>;

const ME = { participantId: 'p-ana', nickname: 'Ana' };
const STATE: BandejaPublicState = {
  roundNumber: 1,
  total: 3,
  players: 1,
  ranking: [{ nickname: 'Ana', taps: 3, online: true }],
};

function harness(viewer: Context['viewer']) {
  const snapshot: ExperienceUiSnapshot<BandejaPublicState, BandejaPrivateState> = {
    instanceStatus: 'RUNNING',
    connection: 'connected',
    participants: [],
    publicState: STATE,
    privateState: { roundNumber: 1, taps: 3 },
  };
  const sendCommand = vi.fn<ExperienceUiContext['sendCommand']>(() =>
    Promise.resolve({ ok: true }),
  );
  const context: Context = {
    role: 'controller',
    experienceKey: 'vuoo.bandeja',
    locale: 'en-GB',
    t: createTestTranslator('en-GB', catalogs),
    configuration: {},
    ...(viewer.participantId ? { me: ME } : {}),
    viewer,
    getSnapshot: () => snapshot,
    subscribe: () => () => undefined,
    onEvent: () => () => undefined,
    sendCommand,
  };
  return { context, sendCommand };
}

const button = (text: string) =>
  [...document.querySelectorAll('button')].find((node) => node.textContent === text);

afterEach(() => {
  document.body.replaceChildren();
});

describe('bandeja phone screen', () => {
  it('player mode: sends only the intention and shows the server score', () => {
    const { context, sendCommand } = harness({ participantId: ME.participantId, isHost: false });
    mountBandejaController(document.body, context, { shared: true });
    button('Tap!')?.dispatchEvent(new Event('pointerdown'));
    expect(sendCommand).toHaveBeenCalledWith('bandeja.tap', {});
    expect(button('New round')?.closest('[hidden]')).not.toBeNull();
    expect(document.body.textContent).toContain('Total taps');
  });

  it('host mode without a seat: host controls, no tap button', () => {
    const { context } = harness({ participantId: null, isHost: true });
    mountBandejaController(document.body, context, { shared: true });
    expect(button('New round')?.closest('[hidden]')).toBeNull();
    expect(button('Tap!')?.closest('[hidden]')).not.toBeNull();
  });

  it('hides the shared view when a big screen shows it', () => {
    const { context } = harness({ participantId: ME.participantId, isHost: false });
    mountBandejaController(document.body, context, { shared: false });
    expect(document.querySelector('.bdj-shared')?.hasAttribute('hidden')).toBe(true);
  });

  it('unmounts cleanly', () => {
    const { context } = harness({ participantId: ME.participantId, isHost: false });
    const unmount = mountBandejaController(document.body, context, { shared: true });
    unmount();
    expect(document.body.children).toHaveLength(0);
  });
});
