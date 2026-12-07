import { devices, expect, type Locator, type Page } from '@playwright/test';
import { catalogs as bandejaCatalogs } from '@vuoo/bandeja/locales';

import { openRoomAsAdmin, openSettings, readQrCode, ROOM_LOCALE, test } from './support.js';

// Bandeja Cooperativa end to end (GDD §14): the creator's screen is the big screen, waiting in the game's lobby with
// the join QR Code; two phones join through it and take the left and the right end; both press Ready and the match
// starts; a phone's slider moves its end of the bar on the server; "End match" in the room settings (a host action;
// the settings ask to confirm every one) discards the match, and "Start match" starts one without Ready.

const BANDEJA = 'vuoo.bandeja';
/** The game screens speak the room's language. */
const game = bandejaCatalogs[ROOM_LOCALE];

async function joinPhone(
  phone: Page,
  joinUrl: string,
  nickname: string,
  copy: { label: string; submit: string },
) {
  await phone.goto(joinUrl);
  await phone.getByLabel(copy.label).fill(nickname);
  await phone.getByRole('button', { name: copy.submit }).click();
  await expect(phone.getByTestId('bandeja-controller')).toBeVisible();
}

/** From the experience page, "Open" on the user's room shows the creator's screen. */
async function openCreatorScreen(page: Page, name: string, label: string) {
  await page.goto(`/experiences/${BANDEJA}`);
  await page
    .getByRole('listitem')
    .filter({ hasText: name })
    .getByRole('link', { name: label })
    .click();
  const screen = page.getByTestId('bandeja-display');
  await expect(screen).toBeVisible();
  return screen;
}

/** Drags the slider's thumb from the bottom to `fraction` of its height, as a finger would. */
async function slide(phone: Page, slider: Locator, fraction: number) {
  const box = await slider.boundingBox();
  if (!box) throw new Error('slider not laid out');
  const x = box.x + box.width / 2;
  await phone.mouse.move(x, box.y + box.height - 2);
  await phone.mouse.down();
  await phone.mouse.move(x, box.y + box.height * (1 - fraction), { steps: 8 });
  await phone.mouse.up();
}

test('two phones take the two ends, Ready starts the match, the slider lifts an end, End and Start match from the settings', async ({
  page,
  newContext,
  t,
  roomLocale,
}) => {
  const name = `Bandeja E2E ${t.locale}`;
  await openRoomAsAdmin(page, name, t, BANDEJA);

  // "Open" shows the big screen in the game's lobby, with the large join QR Code and two free ends.
  const screen = await openCreatorScreen(page, name, t('admin.experience.rooms.openOwn'));
  await expect(screen).toHaveAttribute('data-phase', 'lobby');
  await expect(screen.getByTestId('bandeja-seat-left')).toContainText(
    game['bandeja.display.seatFree'],
  );
  const joinUrl = (await readQrCode(screen.getByTestId('bandeja-join').locator('svg'))) ?? '';
  expect(joinUrl).toMatch(/\/\?code=[A-Z0-9]{6}$/);
  await expect(screen.getByTestId('bandeja-join')).toContainText(joinUrl);

  // The first phone takes the left end (fox), the second the right (panda); the big screen seats them.
  const copy = { label: t('controller.join.nickname.label'), submit: t('controller.join.submit') };
  const ana = await (await newContext({ ...devices['Pixel 7'] })).newPage();
  await joinPhone(ana, joinUrl, 'Ana', copy);
  await expect(ana.getByTestId('bandeja-controller')).toContainText(
    game['bandeja.controller.youAre.left'],
  );
  await expect(ana.getByTestId('bandeja-controller')).toHaveAttribute('data-screen', 'alone');
  const bia = await (await newContext({ ...devices['Pixel 7'] })).newPage();
  await joinPhone(bia, joinUrl, 'Bia', copy);
  await expect(bia.getByTestId('bandeja-controller')).toContainText(
    game['bandeja.controller.youAre.right'],
  );
  await expect(screen.getByTestId('bandeja-seat-left')).toContainText('Ana');
  await expect(screen.getByTestId('bandeja-seat-right')).toContainText('Bia');

  // Both press Ready: Ana's button turns green, and Bia's Ready starts the countdown with the sliders live.
  for (const phone of [ana, bia]) {
    await expect(phone.getByTestId('bandeja-controller')).toHaveAttribute('data-screen', 'lobby');
  }
  await ana.getByTestId('bandeja-ready').click();
  await expect(ana.getByTestId('bandeja-ready')).toHaveAttribute('data-ready', 'true');
  await bia.getByTestId('bandeja-ready').click();
  for (const phone of [ana, bia]) {
    await expect(phone.getByTestId('bandeja-slider')).toBeVisible();
  }
  await expect(screen).toHaveAttribute('data-phase', /^(countdown|playing)$/);

  // Ana lifts her end: once the match is on, the server moves it and her phone's marker follows.
  const slider = ana.getByTestId('bandeja-slider');
  await slide(ana, slider, 0.6);
  await expect(slider).not.toHaveAttribute('data-level', '0');
  await expect(screen).toHaveAttribute('data-phase', 'playing', { timeout: 10_000 });
  await expect
    .poll(() => ana.getByTestId('bandeja-end-marker').evaluate((node) => node.style.bottom), {
      timeout: 10_000,
    })
    .not.toBe('0%');

  // "End match" in the room settings: a host action with its confirmation; the match is discarded.
  await openSettings(page, name, t, BANDEJA);
  const settings = page.getByTestId('room-settings');
  const labels = bandejaCatalogs[roomLocale];
  const end = labels['bandeja.admin.endMatch'];
  await settings.getByRole('button', { name: end, exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: labels['bandeja.admin.endConfirm'], exact: true })
    .last()
    .click();
  await expect(settings.getByRole('status')).toContainText(end);
  for (const phone of [ana, bia]) {
    await expect(phone.getByTestId('bandeja-controller')).toHaveAttribute('data-screen', 'lobby');
    await expect(phone.getByTestId('bandeja-ready')).toHaveAttribute('data-ready', 'false');
  }

  // "Start match" starts one without Ready; the big screen leaves the lobby with the small join card.
  const start = labels['bandeja.admin.startMatch'];
  await settings.getByRole('button', { name: start, exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: start, exact: true }).last().click();
  await expect(settings.getByRole('status')).toContainText(start);
  for (const phone of [ana, bia]) {
    await expect(phone.getByTestId('bandeja-slider')).toBeVisible();
  }
  const again = await openCreatorScreen(page, name, t('admin.experience.rooms.openOwn'));
  await expect(again).toHaveAttribute('data-phase', /^(countdown|playing)$/);
  await expect(again.getByTestId('bandeja-join-mini')).toBeVisible();
  await expect(again.getByTestId('bandeja-score')).toHaveText(/^0\/\d+$/);
});
