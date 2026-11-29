import { devices, expect, type Page } from '@playwright/test';

import { openRoomAsAdmin, openSettings, readQrCode, test } from './support.js';

// Stackles end to end (ADR-0008): the creator's screen is the big screen of the running game, waiting in
// the game's own lobby with the join QR Code; two phones join through it; "Start level" in the room settings (a host
// action) takes the phones and the big screen out of the lobby.

const STACKLES = 'vuoo.stackles';

async function joinPhone(
  phone: Page,
  joinUrl: string,
  nickname: string,
  copy: { label: string; submit: string },
) {
  await phone.goto(joinUrl);
  await phone.getByLabel(copy.label).fill(nickname);
  await phone.getByRole('button', { name: copy.submit }).click();
  await expect(phone.getByTestId('stackles-controller')).toBeVisible();
}

/** From the experience page, "Open" on the user's room shows the creator's screen. */
async function openCreatorScreen(page: Page, name: string, label: string) {
  await page.goto(`/experiences/${STACKLES}`);
  await page
    .getByRole('listitem')
    .filter({ hasText: name })
    .getByRole('link', { name: label })
    .click();
  const screen = page.getByTestId('stackles-display');
  await expect(screen).toBeVisible();
  return screen;
}

test('the creator watches the lobby with the QR Code, two phones join, Start level begins the level', async ({
  page,
  newContext,
  t,
  rt,
}) => {
  const name = `Stackles E2E ${t.locale}`;
  await openRoomAsAdmin(page, name, t, STACKLES);

  // "Open" shows the big screen in the game's lobby, with the large join QR Code.
  const screen = await openCreatorScreen(page, name, t('admin.experience.rooms.openOwn'));
  await expect(screen.getByText(rt('stackles.display.waitingTitle'))).toBeVisible();
  const joinUrl = (await readQrCode(screen.getByTestId('stackles-join').locator('svg'))) ?? '';
  expect(joinUrl).toMatch(/\/\?code=[A-Z0-9]{6}$/);

  // Two phones join through the QR Code and wait in the lobby; the big screen shows them on stage.
  const copy = { label: t('controller.join.nickname.label'), submit: t('controller.join.submit') };
  const phones: Page[] = [];
  for (const nickname of ['Ana', 'Bia']) {
    const phone = await (await newContext({ ...devices['Pixel 7 landscape'] })).newPage();
    await joinPhone(phone, joinUrl, nickname, copy);
    await expect(phone.getByText(rt('stackles.controller.waitingTitle'))).toBeVisible();
    await expect(screen.getByText(nickname, { exact: true })).toBeVisible();
    phones.push(phone);
  }

  // "Start level" in the room settings: a host action with its confirmation.
  await openSettings(page, name, t, STACKLES);
  const settings = page.getByTestId('room-settings');
  const start = t('stackles.admin.start');
  await settings.getByRole('button', { name: start, exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: start, exact: true }).last().click();
  await expect(settings.getByRole('status')).toContainText(start);

  // The phones leave the lobby for the controls; the big screen shows the level and the small join card.
  for (const phone of phones) {
    await expect(phone.getByText(rt('stackles.controller.waitingTitle'))).toBeHidden();
    await expect(phone.getByRole('button', { name: rt('stackles.controller.jump') })).toBeVisible();
  }
  const again = await openCreatorScreen(page, name, t('admin.experience.rooms.openOwn'));
  await expect(again.getByText(rt('stackles.display.level', { level: 1 }))).toBeVisible();
  await expect(again.getByText(rt('stackles.display.waitingTitle'))).toBeHidden();
  await expect(again.getByTestId('stackles-join-mini')).toBeVisible();
});
