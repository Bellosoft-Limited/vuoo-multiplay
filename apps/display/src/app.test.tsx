// @vitest-environment happy-dom
import { createExperienceClient, type MountExperienceUi } from '@vuoo/experience-sdk/client';
import type { ServerMessage } from '@vuoo/contracts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ConnectedScreen } from './app.js';
import type { DisplaySession, DisplayShellState } from './display-session.js';

// The shell mounts the room experience's `display` entrypoint and isolates its failure.

const loaders = vi.hoisted(() => ({
  probe: vi.fn<() => Promise<unknown>>(),
  other: vi.fn<() => Promise<unknown>>(),
}));

vi.mock('./experiences.js', () => ({
  experienceUis: {
    'vuoo.probe': () => loaders.probe(),
    'vuoo.other': () => loaders.other(),
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SHELL: DisplayShellState = {
  connection: { status: 'connected' },
  room: {
    status: 'OPEN',
    locale: 'en-GB',
    name: 'Estande Norte',
    maxParticipants: 30,
    publicCode: null,
  },
};

function setupSession() {
  const client = createExperienceClient({ role: 'display', send: () => null });
  const session: DisplaySession = {
    client,
    getState: () => SHELL,
    subscribe: () => () => undefined,
    start: () => undefined,
    stop: () => undefined,
  };
  const snapshot = (key: string | null) => {
    client.receive({
      type: 'room.snapshot',
      sequence: 1,
      payload: {
        room: {
          status: 'OPEN',
          locale: 'en-GB',
          name: 'Estande Norte',
          maxParticipants: 30,
          publicCode: null,
        },
        participants: [],
        experience:
          key === null
            ? null
            : {
                key,
                status: 'RUNNING',
                stateVersion: 0,
                state: null,
                configuration: { rounds: 3 },
              },
      },
    } as unknown as ServerMessage);
  };
  return { session, snapshot };
}

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

describe('ConnectedScreen with experience', () => {
  let container: HTMLElement;
  let root: Root;

  beforeEach(() => {
    loaders.probe.mockReset();
    loaders.other.mockReset();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it('mounts the display entrypoint inside the shell area, with the room context, and unmounts', async () => {
    const unmount = vi.fn();
    const mount = vi.fn<MountExperienceUi>((element) => {
      element.dataset.mounted = 'sim';
      return unmount;
    });
    loaders.probe.mockResolvedValue({ mount });
    const { session, snapshot } = setupSession();

    act(() => {
      root.render(<ConnectedScreen session={session} onEnded={() => undefined} />);
    });
    expect(container.textContent).toContain('Waiting for the experience');
    expect(mount).not.toHaveBeenCalled();

    act(() => {
      snapshot('vuoo.probe');
    });
    await settle();

    expect(mount).toHaveBeenCalledTimes(1);
    const [element, context] = mount.mock.calls[0] ?? [];
    expect(context).toMatchObject({
      role: 'display',
      experienceKey: 'vuoo.probe',
      configuration: { rounds: 3 },
    });
    // The mounted element is the shell area's (with the full-height class), not the whole screen.
    expect(element?.className).toBe('h-full');
    expect(container.contains(element ?? null)).toBe(true);
    expect(element?.dataset.mounted).toBe('sim');
    expect(container.textContent).not.toContain('Waiting for the experience');
    expect(container.textContent).not.toContain('Could not load');

    act(() => {
      root.unmount();
    });
    expect(unmount).toHaveBeenCalledTimes(1);
    root = createRoot(container);
  });

  it('a load failure shows the alert; the failure goes away when another experience starts', async () => {
    loaders.probe.mockRejectedValue(new Error('chunk unavailable'));
    const mountOther = vi.fn<MountExperienceUi>(() => () => undefined);
    loaders.other.mockResolvedValue({ mount: mountOther });
    const { session, snapshot } = setupSession();

    act(() => {
      root.render(<ConnectedScreen session={session} onEnded={() => undefined} />);
    });
    act(() => {
      snapshot('vuoo.probe');
    });
    await settle();

    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain('Could not load the experience');
    expect(container.textContent).toContain('Estande Norte');

    // The next experience in the same room does not inherit the failure and is mounted.
    act(() => {
      snapshot('vuoo.other');
    });
    await settle();

    expect(container.textContent).not.toContain('Could not load');
    expect(mountOther).toHaveBeenCalledTimes(1);
    expect(mountOther.mock.calls[0]?.[1]).toMatchObject({ experienceKey: 'vuoo.other' });
  });
});
