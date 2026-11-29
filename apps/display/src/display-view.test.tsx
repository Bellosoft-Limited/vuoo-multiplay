import type { ExperienceUiSnapshot } from '@vuoo/experience-sdk/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { DisplayShellState } from './display-session.js';
import { ConnectingScreen, DisplayView } from './display-view.js';
import { PairingForm } from './pairing-form.js';

// The Display presents the room, state and participants for monitors and TVs.

const shell = (overrides: Partial<DisplayShellState> = {}): DisplayShellState => ({
  connection: { status: 'connected' },
  room: {
    status: 'OPEN',
    locale: 'en-GB',
    name: 'Estande Norte',
    maxParticipants: 30,
    publicCode: null,
  },
  ...overrides,
});

const snapshot = (overrides: Partial<ExperienceUiSnapshot> = {}): ExperienceUiSnapshot => ({
  instanceStatus: 'NOT_STARTED',
  connection: 'connected',
  participants: [],
  publicState: null,
  privateState: null,
  ...overrides,
});

const render = (props: Parameters<typeof DisplayView>[0]) =>
  renderToStaticMarkup(<DisplayView {...props} />);

describe('DisplayView', () => {
  it('shows the room name and state', () => {
    const html = render({ shell: shell(), snapshot: snapshot(), experience: null });
    expect(html).toContain('Estande Norte');
    expect(html).toContain('Room open');
    expect(html).toContain('data-status="OPEN"');
  });

  it('a closed room shows its own label', () => {
    const html = render({
      shell: shell({
        room: {
          status: 'CLOSED',
          locale: 'en-GB',
          name: 'Estande Norte',
          maxParticipants: 30,
          publicCode: null,
        },
      }),
      snapshot: snapshot(),
      experience: null,
    });
    expect(html).toContain('Room closed');
  });

  it('without an experience, shows the wait and the invitation to join', () => {
    const html = render({ shell: shell(), snapshot: snapshot(), experience: null });
    expect(html).toContain('Waiting for the experience');
    expect(html).toContain('Waiting for participants');
    expect(html).toContain('No participants · up to 30');
  });

  it('counts only those connected, lists everyone and removes those who dropped', () => {
    const html = render({
      shell: shell(),
      snapshot: snapshot({
        participants: [
          { participantId: 'id-ana', nickname: 'Ana', presence: 'CONNECTED' },
          { participantId: 'id-bia', nickname: 'Bia', presence: 'DISCONNECTED' },
        ],
      }),
      experience: null,
    });
    expect(html).toContain('1 / 30');
    expect(html).toContain('Ana');
    expect(html).toContain('Bia');
    expect(html).toContain('data-presence="DISCONNECTED"');
    // The participant's internal identifier does not go to the screen.
    expect(html).not.toContain('id-ana');
  });

  it('a nickname containing HTML is escaped', () => {
    const html = render({
      shell: shell(),
      snapshot: snapshot({
        participants: [
          { participantId: 'a', nickname: '<img src=x onerror=alert(1)>', presence: 'CONNECTED' },
        ],
      }),
      experience: null,
    });
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
  });

  it('with an experience, shows the instance state and its interface', () => {
    const html = render({
      shell: shell(),
      snapshot: snapshot({ instanceStatus: 'RUNNING' }),
      experience: <div data-testid="experiencia" />,
    });
    expect(html).toContain('In progress');
    expect(html).toContain('data-testid="experiencia"');
    expect(html).not.toContain('Waiting for the experience');
  });

  it('a failure to load the experience warns without taking down the room', () => {
    const html = render({
      shell: shell(),
      snapshot: snapshot(),
      experience: <div />,
      experienceFailed: true,
    });
    expect(html).toContain('Could not load the experience');
    expect(html).toContain('Estande Norte');
  });

  it('temporary drop: discreet notice in the header, without covering the room', () => {
    const quiet = render({ shell: shell(), snapshot: snapshot(), experience: null });
    expect(quiet).not.toContain('Reconnecting…');
    const html = render({
      shell: shell({ connection: { status: 'reconnecting' } }),
      snapshot: snapshot({ connection: 'reconnecting' }),
      experience: null,
    });
    expect(html).toContain('Reconnecting…');
    expect(html).toContain('Estande Norte');
  });

  it('server without a room name: uses a neutral title and omits the limit', () => {
    const html = render({
      shell: shell({
        room: {
          status: 'OPEN',
          locale: 'en-GB',
          name: null,
          maxParticipants: null,
          publicCode: null,
        },
      }),
      snapshot: snapshot(),
      experience: null,
    });
    expect(html).toContain('>Room<');
    expect(html).not.toContain(' / ');
  });

  it('does not depend on hover and fills the screen height, without page scrolling', () => {
    const html = render({ shell: shell(), snapshot: snapshot(), experience: null });
    expect(html).not.toContain('hover:');
    expect(html).toContain('h-dvh');
  });
});

describe('ConnectingScreen and PairingForm', () => {
  it('waits for the room with a status notice', () => {
    expect(renderToStaticMarkup(<ConnectingScreen locale="en-GB" />)).toContain(
      'Connecting to the room',
    );
  });

  it('the pairing code field is labelled, has no autofill and no credential field is left', () => {
    const html = renderToStaticMarkup(<PairingForm onPaired={() => undefined} />);
    expect(html).toContain('autoComplete="off"');
    expect(html).toMatch(/<label[^>]*for="pairing-code"/);
    expect(html).not.toContain('type="password"');
    expect(html).not.toMatch(/credential/i);
  });

  it('returns to the form with the reason, as an alert', () => {
    const html = renderToStaticMarkup(
      <PairingForm
        onPaired={() => undefined}
        notice={{
          title: 'Room closed',
          description: 'The room was closed by the administrator.',
        }}
      />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('Room closed');
    expect(html).toContain('The room was closed by the administrator.');
  });
});
