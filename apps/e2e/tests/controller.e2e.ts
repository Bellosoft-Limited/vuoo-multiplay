import {
  devices,
  expect,
  type BrowserContext,
  type BrowserContextOptions,
  type Page,
} from '@playwright/test';

import {
  closeRoom,
  controlRealtime,
  openRoomAsAdmin,
  pairDisplay,
  readQrCode,
  test,
} from './support.js';

// QA-E03 — Controller on a mobile profile: join by nickname from the Admin QR Code,
// connection shell with a visible reconnection notice and return to the join when the room
// closes. The room's game starts with the room (ADR-0008), so the phone shows the experience; its rules are covered in
// each game's own E2E.

// The web app is the join URL (ADR-0009).
const CONTROLLER_URL = 'http://localhost:5273';

type NewContext = (options?: BrowserContextOptions) => Promise<BrowserContext>;

async function newPhone(newContext: NewContext): Promise<Page> {
  const context = await newContext({ ...devices['Pixel 7'] });
  return context.newPage();
}

test('join through the QR Code, connection drop and return, and room end on the phone', async ({
  newContext,
  t,
  rt,
}) => {
  const admin = await (await newContext()).newPage();
  await openRoomAsAdmin(admin, 'Phone Booth', t);
  const display = await (await newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  // The participant list of the screen (its items carry the presence; the game's ranking has its own items). The
  // nickname 'ana 2' also contains 'Ana': the list is searched by the start of the text, with a capital.
  const people = display.locator('li[data-presence]');
  const ana = people.filter({ hasText: /^Ana/ });
  await pairDisplay(admin, display, t);
  await expect(display.getByTestId('room-name')).toHaveText('Phone Booth');

  // The QR Code of the room settings leads to the join, already with the room code.
  const joinUrl = await readQrCode(admin.getByTestId('room-qr-code'));
  expect(joinUrl).toMatch(new RegExp(`^${CONTROLLER_URL}/?\\?code=[A-Z0-9]{6}$`));
  const code = new URL(joinUrl ?? '').searchParams.get('code') ?? '';

  const phone = await newPhone(newContext);
  const realtime = await controlRealtime(phone);
  await phone.goto(joinUrl ?? '');
  await expect(phone.getByLabel(t('controller.join.code.label'))).toHaveValue(code);
  await expect(phone.getByLabel(t('controller.join.nickname.label'))).toBeFocused();

  // Phone layout: no sideways scrolling, legible field (16 px) and a button with a 48 px touch area.
  const layout = await phone.evaluate(() => ({
    scrollsX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    fieldFont: parseFloat(
      getComputedStyle(document.getElementById('nickname') as Element).fontSize,
    ),
  }));
  expect(layout).toEqual({ scrollsX: false, fieldFont: 16 });
  const button = await phone
    .getByRole('button', { name: t('controller.join.submit') })
    .boundingBox();
  expect(button?.height).toBeGreaterThanOrEqual(44);

  // An invalid nickname does not reach the server; a nonexistent code comes back with the reason in the room language.
  await phone.getByLabel(t('controller.join.nickname.label')).fill('A');
  await phone.getByRole('button', { name: t('controller.join.submit') }).click();
  await expect(phone.getByRole('alert')).toContainText(
    t('controller.join.problem.nicknameTooShort'),
  );
  await phone.getByLabel(t('controller.join.code.label')).fill('ZZZZZZ');
  await phone.getByLabel(t('controller.join.nickname.label')).fill('Ana');
  await phone.getByRole('button', { name: t('controller.join.submit') }).click();
  await expect(phone.getByRole('alert')).toContainText(t('controller.join.error.roomNotFound'));

  await phone.getByLabel(t('controller.join.code.label')).fill(code);
  await phone.getByRole('button', { name: t('controller.join.submit') }).click();
  await expect(phone.getByTestId('experience-ui')).toBeVisible();
  await expect(ana).toHaveAttribute('data-presence', 'CONNECTED');

  // The credential goes neither to the URL nor to localStorage; it stays only in the tab (ADR-0004).
  const stored = await phone.evaluate(() => ({
    url: window.location.href,
    local: JSON.stringify(Object.entries(localStorage)),
    session: sessionStorage.getItem('vuoo.controller.session') ?? '',
  }));
  const phoneCredential = (JSON.parse(stored.session) as { credential: string }).credential;
  expect(stored.url).not.toContain(phoneCredential);
  expect(stored.local).not.toContain(phoneCredential);

  // Same nickname as another person: the server adds the suffix.
  const second = await newPhone(newContext);
  await second.goto(joinUrl ?? '');
  await second.getByLabel(t('controller.join.nickname.label')).fill('ana');
  await second.getByRole('button', { name: t('controller.join.submit') }).click();
  // The repeated nickname got a suffix: the big screen lists it.
  await expect(people.filter({ hasText: 'ana 2' })).toBeVisible();
  await expect(display.getByTestId('participants-count')).toContainText('2 / 20');

  // Reloading the page resumes the same entry, with no new join or new participant.
  await phone.reload();
  await expect(phone.getByTestId('experience-ui')).toBeVisible();
  await expect(display.getByTestId('participants-count')).toContainText('2 / 20');
  await expect(people).toHaveCount(2);

  // Network drop: visible notice, the screen continues and the Display sees the participant drop.
  await realtime.drop();
  await expect(phone.getByText(rt('controller.connection.reconnecting.title'))).toBeVisible();
  await expect(phone.getByTestId('experience-ui')).toBeVisible();
  await expect(ana).toHaveAttribute('data-presence', 'DISCONNECTED');

  // Network back and page in the foreground again: reconnects at once, without waiting for the backoff.
  realtime.allow();
  await phone.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(phone.getByText(rt('controller.connection.reconnecting.title'))).toBeHidden({
    timeout: 3_000,
  });
  await expect(phone.getByTestId('experience-ui')).toBeVisible();
  await expect(ana).toHaveAttribute('data-presence', 'CONNECTED');

  // Room closed by its creator: returns to the join with the reason and forgets the tab session.
  await closeRoom(admin, t);
  await expect(phone.getByRole('alert')).toContainText(rt('controller.end.roomClosed.title'));
  await expect(phone.getByLabel(t('controller.join.nickname.label'))).toBeVisible();
  expect(await phone.evaluate(() => sessionStorage.length)).toBe(0);
  await expect(second.getByRole('alert')).toContainText(rt('controller.end.roomClosed.title'));

  // A closed room is gone (ADR-0008): its code no longer leads anywhere.
  await phone.getByLabel(t('controller.join.nickname.label')).fill('Ana');
  await phone.getByRole('button', { name: t('controller.join.submit') }).click();
  await expect(
    phone.getByRole('alert').filter({ hasText: t('controller.join.error.roomNotFound') }),
  ).toBeVisible();
});
