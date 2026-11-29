import { expect, type Page } from '@playwright/test';

import {
  DISPLAY_URL,
  closeRoom,
  enterPairingCode,
  openRoomAsAdmin,
  pairDisplay,
  requestPairingCode,
  test,
} from './support.js';

// The Display shows the room, the state and the participants in real time, with a layout for
// monitors and televisions. The participant joins over HTTP and connects to the realtime through a WebSocket
// opened on a page of the Display origin (the Controller only arrives in). The Display is paired with a
// one-time code the creator reads out. Before pairing the screen speaks the browser's language; once in the
// room, the room's (pt-BR, the only locale of TypeShot).

const SERVER_URL = 'http://127.0.0.1:3100';

/** Joins the room over HTTP and opens the realtime as the Controller will (credential in the payload). */
async function joinAndConnect(page: Page, code: string, nickname: string) {
  const response = await page.request.post(`${SERVER_URL}/api/v1/rooms/join`, {
    data: { publicCode: code, nickname },
  });
  expect(response.status()).toBe(201);
  const { credential } = (await response.json()) as { credential: string };
  await page.goto(DISPLAY_URL);
  await page.evaluate(async (token) => {
    const socket = new WebSocket(`ws://${window.location.host}/realtime`);
    Object.assign(window, { participantSocket: socket });
    await new Promise<void>((resolve, reject) => {
      socket.onopen = () => {
        socket.send(
          JSON.stringify({
            protocolVersion: 1,
            messageId: crypto.randomUUID(),
            type: 'connection.authenticate',
            sentAt: new Date().toISOString(),
            payload: { credential: token },
          }),
        );
      };
      socket.onmessage = (event) => {
        if ((JSON.parse(event.data as string) as { type: string }).type === 'room.snapshot')
          resolve();
      };
      socket.onerror = () => {
        reject(new Error('failed to connect the participant'));
      };
    });
  }, credential);
}

test('Display shows room, state and participants in real time and the end of the session', async ({
  newContext,
  t,
  rt,
}) => {
  const admin = await (await newContext()).newPage();
  const { code } = await openRoomAsAdmin(admin, 'Display Booth', t);

  // A wrong code is refused with its own message, without bringing down the entry screen.
  const display = await (await newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  await display.goto(DISPLAY_URL);
  const pairingCode = await requestPairingCode(admin, t);
  const wrong = pairingCode === 'ZZZZZZ' ? 'YYYYYY' : 'ZZZZZZ';
  await enterPairingCode(display, wrong, t);
  await expect(display.getByRole('alert')).toContainText(t('display.pairing.error.invalid'));

  // The right code pairs the screen.
  await enterPairingCode(display, pairingCode, t);

  // Room identification and state; the game started with the room (ADR-0008), and no participants yet.
  await expect(display.getByTestId('room-name')).toHaveText('Display Booth');
  await expect(display.getByTestId('room-status')).toHaveText(rt('display.roomStatus.open'));
  await expect(display.getByTestId('experience-status')).not.toHaveText(
    rt('display.instance.notStarted'),
  );
  // Zero participants uses the exact `0` form of the plural message (docs/localization.md).
  await expect(display.getByTestId('participants-count')).toHaveText(
    rt('display.participants.countLimit', { count: 0, limit: 20 }),
  );

  // Neither the code nor the credential goes to the URL or to the browser storage.
  expect(display.url()).not.toContain(pairingCode);
  const stored = await display.evaluate(() =>
    JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]),
  );
  expect(stored).not.toContain(pairingCode);
  expect(stored).not.toMatch(/[A-Za-z0-9_-]{43}/);

  // The code works once: a second screen typing it is told it expired or was already used.
  const reuse = await (await newContext()).newPage();
  await reuse.goto(DISPLAY_URL);
  await enterPairingCode(reuse, pairingCode, t);
  await expect(reuse.getByRole('alert')).toContainText(t('display.pairing.error.expired'));

  // Participants join in real time. The shell's list, not the game's ranking, which also names them.
  const participants = display.getByRole('complementary', {
    name: rt('display.participants.label'),
  });
  const people = await (await newContext()).newPage();
  await joinAndConnect(people, code, 'Ana');
  await expect(participants.getByRole('listitem').filter({ hasText: 'Ana' })).toHaveAttribute(
    'data-presence',
    'CONNECTED',
  );
  await expect(display.getByTestId('participants-count')).toContainText('1 / 20');

  const bia = await (await newContext()).newPage();
  await joinAndConnect(bia, code, 'Bia');
  await expect(display.getByTestId('participants-count')).toContainText('2 / 20');

  // Whoever drops is dimmed in the list (within the resume window) and stops counting.
  await people.evaluate(() => {
    (window as unknown as { participantSocket: WebSocket }).participantSocket.close();
  });
  await expect(participants.getByRole('listitem').filter({ hasText: 'Ana' })).toHaveAttribute(
    'data-presence',
    'DISCONNECTED',
  );
  await expect(display.getByTestId('participants-count')).toContainText('1 / 20');

  // Closing the room in its settings takes the Display back to the entry, with the reason.
  await closeRoom(admin, t);
  await expect(display.getByRole('alert')).toContainText(rt('display.end.roomClosed.title'));
  await expect(display.getByLabel(t('display.pairing.label'))).toBeVisible();
});

test('layout for monitor and television: no scrolling and scaled by screen width', async ({
  newContext,
  t,
}) => {
  const admin = await (await newContext()).newPage();
  const { code } = await openRoomAsAdmin(admin, `Screen Stand ${t.locale}`, t);

  const display = await (await newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  await pairDisplay(admin, display, t);
  await expect(display.getByTestId('room-name')).toHaveText(`Screen Stand ${t.locale}`);

  // Many participants: the page does not scroll, the list stays within the screen.
  for (let i = 1; i <= 18; i++) {
    const guest = await (await newContext()).newPage();
    await joinAndConnect(guest, code, `Person ${String(i)}`);
  }
  await expect(display.getByTestId('participants-count')).toContainText('18 / 20');

  const fits = () =>
    display.evaluate(() => {
      const root = document.documentElement;
      return {
        fontSize: parseFloat(getComputedStyle(root).fontSize),
        scrollsX: root.scrollWidth > root.clientWidth,
        scrollsY: root.scrollHeight > root.clientHeight,
      };
    });
  expect(await fits()).toEqual({ fontSize: 24, scrollsX: false, scrollsY: false });

  await display.setViewportSize({ width: 3840, height: 2160 });
  expect(await fits()).toEqual({ fontSize: 48, scrollsX: false, scrollsY: false });

  await display.setViewportSize({ width: 1280, height: 720 });
  expect(await fits()).toEqual({ fontSize: 16, scrollsX: false, scrollsY: false });
  await expect(display.getByTestId('room-name')).toBeVisible();
  await expect(display.getByRole('listitem').filter({ hasText: 'Person 1' }).first()).toBeVisible();
});
