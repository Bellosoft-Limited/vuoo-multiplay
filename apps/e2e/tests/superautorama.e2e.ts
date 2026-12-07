import { devices, expect, type Page } from '@playwright/test';
import { catalogs as superautoramaCatalogs } from '@vuoo/superautorama/locales';

import { openRoomAsAdmin, openSettings, readQrCode, test } from './support.js';

// Super Autorama end to end (GDD §15): the creator's screen is the big screen of the running game, waiting in the
// game's lobby with the join QR Code; two phones join through it and get a lane each; "Start race" in the room
// settings (a host action) starts the countdown, the phones show the throttle trigger and the big screen leaves the
// lobby.

const SUPERAUTORAMA = 'vuoo.superautorama';

async function joinPhone(
  phone: Page,
  joinUrl: string,
  nickname: string,
  copy: { label: string; submit: string },
) {
  await phone.goto(joinUrl);
  await phone.getByLabel(copy.label).fill(nickname);
  await phone.getByRole('button', { name: copy.submit }).click();
  await expect(phone.getByTestId('superautorama-controller')).toBeVisible();
}

/** From the experience page, "Open" on the user's room shows the creator's screen. */
async function openCreatorScreen(page: Page, name: string, label: string) {
  await page.goto(`/experiences/${SUPERAUTORAMA}`);
  await page
    .getByRole('listitem')
    .filter({ hasText: name })
    .getByRole('link', { name: label })
    .click();
  const screen = page.getByTestId('superautorama-display');
  await expect(screen).toBeVisible();
  return screen;
}

test('the creator watches the lobby with the QR Code, two phones take a lane, Start race begins the race', async ({
  page,
  newContext,
  t,
  roomLocale,
}) => {
  const name = `Super Autorama E2E ${t.locale}`;
  await openRoomAsAdmin(page, name, t, SUPERAUTORAMA);

  // "Open" shows the big screen in the game's lobby, with the large join QR Code.
  const screen = await openCreatorScreen(page, name, t('admin.experience.rooms.openOwn'));
  await expect(screen.getByTestId('superautorama-phase')).toHaveAttribute('data-phase', 'lobby');
  const joinUrl = (await readQrCode(screen.getByTestId('superautorama-join').locator('svg'))) ?? '';
  expect(joinUrl).toMatch(/\/\?code=[A-Z0-9]{6}$/);

  // Two phones join through the QR Code; each gets a lane, and the big screen lists them.
  const copy = { label: t('controller.join.nickname.label'), submit: t('controller.join.submit') };
  const phones: Page[] = [];
  for (const nickname of ['Ana', 'Bia']) {
    const phone = await (await newContext({ ...devices['Pixel 7'] })).newPage();
    await joinPhone(phone, joinUrl, nickname, copy);
    await expect(screen.getByText(nickname, { exact: true }).first()).toBeVisible();
    phones.push(phone);
  }

  // "Start race" in the room settings: a host action; the settings ask to confirm every one.
  await openSettings(page, name, t, SUPERAUTORAMA);
  const settings = page.getByTestId('room-settings');
  const start = superautoramaCatalogs[roomLocale]['superautorama.admin.startRace'];
  await settings.getByRole('button', { name: start, exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: start, exact: true }).last().click();
  await expect(settings.getByRole('status')).toContainText(start);

  // The phones show the throttle trigger (live from the countdown); the big screen has left the lobby.
  for (const phone of phones) {
    await expect(phone.getByTestId('superautorama-trigger')).toBeVisible();
  }
  const again = await openCreatorScreen(page, name, t('admin.experience.rooms.openOwn'));
  await expect(again.getByTestId('superautorama-phase')).toHaveAttribute(
    'data-phase',
    /^(countdown|racing)$/,
  );
  await expect(again.getByTestId('superautorama-join-mini')).toBeVisible();
});
