import { devices, expect } from '@playwright/test';

import { GAME, ROOM_LOCALE, WEB_URL, signInAsAdmin, test } from './support.js';

// (ADR-0005, ADR-0008): sign-in opens the only way in, the experience menu. A signed-in user goes
// to an experience and creates a room with one click: it opens, its game starts and the creator lands on the screen
// the game declares (TypeShot: the big screen, which only watches). Back on the experience page the room is listed as
// theirs, with Open and settings. A person without an account cannot browse, but joins straight away with the link.

test('signed-in menu, one-click room on the creator screen, own room listed; the link needs no account', async ({
  page,
  newContext,
  t,
  rt,
}) => {
  // Without a session the menu and the experience pages lead to sign-in.
  await page.goto(`/experiences/${GAME}`);
  await expect(page).toHaveURL(/\/login$/);

  // Signed in, the menu lists the experiences; there is no "My rooms" any more (ADR-0008).
  await signInAsAdmin(page, t);
  await expect(page.getByRole('link', { name: t('admin.layout.myRooms') })).toHaveCount(0);
  const card = page.getByRole('link', { name: new RegExp(t('typeshot.catalog.title')) });
  await card.click();
  await expect(page.getByRole('heading', { name: t('typeshot.catalog.title') })).toBeVisible();
  await expect(page.getByText(t('typeshot.catalog.description'))).toBeVisible();

  // "Create room" opens the form with this experience chosen and the room public by default.
  const name = `Front door ${t.locale}`;
  await page.getByRole('link', { name: t('admin.experience.create') }).click();
  await expect(
    page.getByLabel(t('admin.createRoom.experience.label'), { exact: true }),
  ).toHaveValue(GAME);
  await expect(page.getByLabel(t('admin.createRoom.visibility.label'))).toHaveValue('public');
  await page.getByLabel(t('admin.createRoom.name.label')).fill(name);
  await page.getByLabel(t('admin.createRoom.locale.label')).selectOption(ROOM_LOCALE);
  await page.getByRole('button', { name: t('admin.createRoom.submit') }).click();

  // One click: the creator lands on the big screen of the running game, with the join QR Code.
  await expect(page).toHaveURL(/\/rooms\/[^/]+\/screen$/);
  await expect(page.getByTestId('typeshot-display')).toBeVisible();
  await expect(page.getByTestId('typeshot-join')).toBeVisible();
  await expect(page.getByText(rt('typeshot.display.waitingForPlayers'))).toBeVisible();

  // Back on the experience page the room is listed as the user's own, with Open and settings, never "Join as player".
  await page.goto(`/experiences/${GAME}`);
  const item = page.getByRole('listitem').filter({ hasText: name });
  await expect(item).toContainText(t('admin.experience.rooms.yours'));
  await expect(item.getByRole('link', { name: t('admin.experience.rooms.join') })).toHaveCount(0);
  await expect(
    item.getByRole('button', { name: t('admin.settings.open', { room: name }) }),
  ).toBeVisible();
  const code = (await item.locator('.font-mono').innerText()).replace(/\s/g, '');
  await item.getByRole('link', { name: t('admin.experience.rooms.openOwn') }).click();
  await expect(page.getByTestId('typeshot-display')).toBeVisible();

  // A phone without an account: the menu leads to sign-in, the shared link joins with a nickname, and the creator's
  // screen shows the new player.
  const phone = await (await newContext({ ...devices['Pixel 7'] })).newPage();
  await phone.goto(`${WEB_URL}/experiences/${GAME}`);
  await expect(phone).toHaveURL(/\/login$/);
  await phone.goto(`${WEB_URL}/?code=${code}`);
  await expect(phone.getByLabel(t('controller.join.code.label'))).toHaveValue(code);
  await expect(phone.getByLabel(t('controller.join.nickname.label'))).toHaveValue('');
  await phone.getByLabel(t('controller.join.nickname.label')).fill('Bia');
  await phone.getByRole('button', { name: t('controller.join.submit') }).click();
  await expect(phone.getByTestId('typeshot-controller')).toBeVisible();
  await expect(page.getByTestId('typeshot-display').getByText('Bia').first()).toBeVisible();

  // The creator can still play through the link; signed in, the nickname starts as the display name (ADR-0005).
  await page.goto(`/join?code=${code}`);
  await expect(page.getByLabel(t('controller.join.code.label'))).toHaveValue(code);
  await expect(page.getByLabel(t('controller.join.nickname.label'))).toHaveValue('Admin E2E');
  await page.getByRole('button', { name: t('controller.join.submit') }).click();
  await expect(page.getByTestId('typeshot-controller')).toBeVisible();
});
