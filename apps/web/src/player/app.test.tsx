// @vitest-environment happy-dom
import type { ParticipantJoinResponse, ServerMessage } from '@vuoo/contracts';
import { createExperienceClient, type MountExperienceUi } from '@vuoo/experience-sdk/client';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ConnectedScreen } from './app.js';
import type { ControllerSession, ControllerShellState } from './controller-session.js';
import { JoinForm } from './join-form.js';
import { JoinError } from './join-api.js';

// Joining by nickname and the Controller shell: the experience takes the screen, the
// shell only warns about the connection and isolates the experience's failure.

const loaders = vi.hoisted(() => ({
  probe: vi.fn<() => Promise<unknown>>(),
  other: vi.fn<() => Promise<unknown>>(),
}));

vi.mock('../experiences.js', () => ({
  experienceUis: {
    'vuoo.probe': () => loaders.probe(),
    'vuoo.other': () => loaders.other(),
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ANA = '7f1e2d3c-4b5a-4c6d-8e9f-0a1b2c3d4e5f';
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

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

function type(selector: string, value: string) {
  const input = container.querySelector<HTMLInputElement>(selector);
  if (!input) throw new Error(`field ${selector} not found`);
  // React tracks the value through the native setter; assigning `value` directly does not fire `onChange`.
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  act(() => {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- called with the element as `this`
    Reflect.apply(descriptor?.set ?? (() => undefined), input, [value]);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function submit() {
  const form = container.querySelector('form');
  if (!form) throw new Error('form not found');
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await Promise.resolve();
  });
}

describe('JoinForm', () => {
  const joined: ParticipantJoinResponse = {
    participantId: ANA,
    nickname: 'Ana',
    credential: 'credencial-do-participante-0123456789',
  };

  it('takes the code from the QR Code, focuses the nickname, and joins with both fields', async () => {
    const join = vi.fn(() => Promise.resolve(joined));
    const onJoined = vi.fn();
    act(() => {
      root.render(<JoinForm initialCode="abc234" onJoined={onJoined} join={join} />);
    });
    expect(container.querySelector<HTMLInputElement>('#code')?.value).toBe('abc234');
    expect(container.querySelector<HTMLInputElement>('#nickname')?.value).toBe('');
    // Associated labels and a 48 px touch target.
    expect(container.querySelector('label[for="nickname"]')?.textContent).toBe('Nickname');
    expect(container.querySelector('button[type="submit"]')?.className).toContain('h-12');

    type('#nickname', ' Ana ');
    await submit();
    expect(join).toHaveBeenCalledWith({ publicCode: 'ABC234', nickname: ' Ana ' });
    expect(onJoined).toHaveBeenCalledWith(joined);
  });

  it('checks the fields before sending and explains the problem without calling the server', async () => {
    const join = vi.fn(() => Promise.resolve(joined));
    act(() => {
      root.render(<JoinForm initialCode="" onJoined={() => undefined} join={join} />);
    });
    await submit();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Invalid room code');

    type('#code', 'ABC234');
    type('#nickname', 'A');
    await submit();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('at least 2');
    expect(join).not.toHaveBeenCalled();
  });

  it('a server refusal appears in the browser locale and the person can try again', async () => {
    const join = vi
      .fn<() => Promise<ParticipantJoinResponse>>()
      .mockRejectedValueOnce(new JoinError('ROOM_FULL'))
      .mockResolvedValueOnce(joined);
    const onJoined = vi.fn();
    act(() => {
      root.render(<JoinForm initialCode="ABC234" onJoined={onJoined} join={join} />);
    });
    type('#nickname', 'Ana');
    await submit();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('The room is full.');
    expect(onJoined).not.toHaveBeenCalled();
    expect(container.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(
      false,
    );

    await submit();
    expect(onJoined).toHaveBeenCalledWith(joined);
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('shows why it returned to join (room closed, session lost)', () => {
    act(() => {
      root.render(
        <JoinForm
          initialCode="ABC234"
          notice={{ title: 'Room closed', description: 'Thank you for taking part!' }}
          onJoined={() => undefined}
        />,
      );
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Room closed');
  });
});

function setupSession(connection: ControllerShellState['connection'] = { status: 'connected' }) {
  const client = createExperienceClient({ role: 'controller', send: () => null });
  let shell: ControllerShellState = { connection, roomStatus: 'OPEN', locale: 'en-GB' };
  const listeners = new Set<() => void>();
  const session: ControllerSession = {
    client,
    getState: () => shell,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start: () => undefined,
    resume: () => undefined,
    stop: () => undefined,
  };
  const setConnection = (next: ControllerShellState['connection']) => {
    shell = { ...shell, connection: next };
    for (const listener of [...listeners]) listener();
  };
  const snapshot = (key: string | null) => {
    client.receive({
      type: 'room.snapshot',
      sequence: 1,
      payload: {
        room: { status: 'OPEN' },
        self: { participantId: ANA, nickname: 'Ana', presence: 'CONNECTED' },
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
  return { session, snapshot, setConnection };
}

describe('ConnectedScreen', () => {
  it('with no experience loaded, the shell shows the wait with the nickname', () => {
    const { session, snapshot } = setupSession();
    act(() => {
      root.render(<ConnectedScreen session={session} onEnded={() => undefined} />);
    });
    act(() => {
      snapshot(null);
    });
    expect(container.textContent).toContain('You are in the room');
    expect(container.querySelector('[data-testid="my-nickname"]')?.textContent).toBe('Ana');
    expect(loaders.probe).not.toHaveBeenCalled();
  });

  it('with an experience, mounts the controller entrypoint full screen, with its own context', async () => {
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
    act(() => {
      snapshot('vuoo.probe');
    });
    await settle();

    expect(mount).toHaveBeenCalledTimes(1);
    const [element, context] = mount.mock.calls[0] ?? [];
    expect(context).toMatchObject({
      role: 'controller',
      experienceKey: 'vuoo.probe',
      configuration: { rounds: 3 },
      me: { participantId: ANA, nickname: 'Ana' },
    });
    expect(element?.className).toContain('min-h-dvh');
    expect(element?.dataset.mounted).toBe('sim');
    // The shell leaves the scene: waiting and ending are handled by the experience (ADR-0009).
    expect(container.textContent).not.toContain('You are in the room');

    act(() => {
      root.unmount();
    });
    expect(unmount).toHaveBeenCalledTimes(1);
    root = createRoot(container);
  });

  it('network drop: the notice appears over the experience, which stays mounted, and disappears on return', async () => {
    const unmount = vi.fn();
    loaders.probe.mockResolvedValue({ mount: () => unmount });
    const { session, snapshot, setConnection } = setupSession();
    act(() => {
      root.render(<ConnectedScreen session={session} onEnded={() => undefined} />);
    });
    act(() => {
      snapshot('vuoo.probe');
    });
    await settle();
    expect(container.textContent).not.toContain('Reconnecting');

    act(() => {
      setConnection({ status: 'reconnecting' });
    });
    const banner = container.querySelector('[role="status"]');
    expect(banner?.textContent).toContain('Reconnecting');
    expect(banner?.parentElement?.className).toContain('pointer-events-none');
    expect(unmount).not.toHaveBeenCalled();

    act(() => {
      setConnection({ status: 'connected' });
    });
    expect(container.textContent).not.toContain('Reconnecting');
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
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'Could not load the experience',
    );

    act(() => {
      snapshot('vuoo.other');
    });
    await settle();
    expect(container.textContent).not.toContain('Could not load');
    expect(mountOther).toHaveBeenCalledTimes(1);
  });

  it('end of session notifies the shell with the reason; unmounting the own session does not count', () => {
    const onEnded = vi.fn();
    const { session, setConnection } = setupSession();
    act(() => {
      root.render(<ConnectedScreen session={session} onEnded={onEnded} />);
    });
    act(() => {
      setConnection({ status: 'ended', end: { reason: 'stopped' } });
    });
    expect(onEnded).not.toHaveBeenCalled();

    act(() => {
      setConnection({ status: 'ended', end: { reason: 'room-closed', roomClosed: 'closed' } });
    });
    expect(onEnded).toHaveBeenCalledWith({
      title: 'Room closed',
      description: 'Thank you for taking part!',
    });
  });
});
