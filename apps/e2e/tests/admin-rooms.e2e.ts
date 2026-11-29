import { expect } from '@playwright/test';

import {
  GAME,
  WEB_URL,
  closeRoom,
  openRoomAsAdmin,
  readQrCode,
  requestPairingCode,
  submitLocalSignIn,
  test,
} from './support.js';

// (ADR-0008): the creator controls their open room from its settings on the experience page: the join
// link and a legible QR Code (screen and full screen), visibility, pairing another screen by code, the game's host
// actions, restart and close, which ends the room for good.

test('login refuses a wrong password and no session leads to login', async ({ page, t }) => {
  await page.goto('/rooms/new');
  await expect(page).toHaveURL(/\/login$/);
  await submitLocalSignIn(page, t, 'wrong-password-123');
  await expect(page.getByRole('alert')).toHaveText(t('admin.login.error.wrongCredentials'));

  await submitLocalSignIn(page, t);
  // Returns to where it was before the login.
  await expect(page.getByText(t('admin.createRoom.title'))).toBeVisible();
});

test('room settings: QR Code, visibility, pairing, host action, restart and close', async ({
  page,
  context,
  t,
}) => {
  const name = `Booth E2E ${t.locale}`;
  const { code } = await openRoomAsAdmin(page, name, t);
  const settings = page.getByTestId('room-settings');

  // QR Code and URL: the QR leads exactly to the URL shown, with only the public code.
  expect(code).toMatch(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/);
  const joinUrl = `${WEB_URL}/?code=${code}`;
  await expect(settings.getByTestId('room-join-url')).toHaveText(`localhost:5273/?code=${code}`);
  expect(await readQrCode(settings.getByTestId('room-qr-code'))).toBe(joinUrl);

  // Full screen for a support monitor.
  const qrPageOpened = context.waitForEvent('page');
  await settings.getByRole('link', { name: t('admin.join.fullscreen') }).click();
  const qrPage = await qrPageOpened;
  await expect(qrPage.getByText(name)).toBeVisible();
  expect(await readQrCode(qrPage.getByTestId('room-qr-code'))).toBe(joinUrl);
  await qrPage.close();

  // Visibility: the room becomes private.
  await settings.getByLabel(t('admin.createRoom.visibility.label')).selectOption('private');
  await expect(settings.getByLabel(t('admin.createRoom.visibility.label'))).toHaveValue('private');

  // Another screen pairs with a 6-character code; asking again replaces it.
  const first = await requestPairingCode(page, t);
  expect(first).toMatch(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/);
  await expect(settings.getByTestId('pairing-expiry')).toContainText(/[1-5]\D/);
  expect(await requestPairingCode(page, t)).not.toBe(first);

  // The game's host action (TypeShot "New round") asks for confirmation and is applied.
  await settings.getByRole('button', { name: t('typeshot.admin.newRound') }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: t('typeshot.admin.confirm') })
    .click();
  await expect(settings.getByRole('status')).toContainText(t('typeshot.admin.newRound'));

  // Restart asks for confirmation; the code stays the same.
  await settings
    .getByRole('button', { name: t('admin.room.action.restart.label'), exact: true })
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: t('admin.room.action.restart.confirmLabel') })
    .click();
  await expect(settings.getByRole('status')).toContainText(t('admin.settings.restarted'));
  expect(await readQrCode(settings.getByTestId('room-qr-code'))).toBe(joinUrl);

  // The private room is still the user's, tagged, before it is closed.
  await settings.getByRole('button', { name: t('admin.settings.done') }).click();
  const item = page.getByRole('listitem').filter({ hasText: name });
  await expect(item).toContainText(t('admin.experience.rooms.private'));

  // Closing ends the room: it disappears from the list, also after a reload.
  await page.getByRole('button', { name: t('admin.settings.open', { room: name }) }).click();
  await closeRoom(page, t);
  await expect(page.getByRole('listitem').filter({ hasText: name })).toHaveCount(0);
  await page.goto(`/experiences/${GAME}`);
  await expect(page.getByRole('listitem').filter({ hasText: name })).toHaveCount(0);

  // Signing out ends the session: the menu leads to sign-in.
  await page.getByRole('button', { name: t('admin.layout.signOut') }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
});
