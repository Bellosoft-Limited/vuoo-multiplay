import { devices, expect, type Page } from '@playwright/test';
import { catalogs as superautoramaCatalogs } from '@vuoo/superautorama/locales';

import { openRoomAsAdmin, openSettings, readQrCode, ROOM_LOCALE, test } from './support.js';

// Super Autorama end to end (GDD §17): the creator's screen is the big screen of the running game, waiting in the
// game's lobby with the join QR Code; two phones join through it and get a lane each; "Start race" in the room
// settings (a host action, confirmed in the platform's dialog) starts the countdown, the phones show the throttle trigger and the big screen leaves the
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

/** Runs a host action from the room settings and confirms it in the platform's dialog. */
async function hostAction(page: Page, label: string) {
  const settings = page.getByTestId('room-settings');
  await settings.getByRole('button', { name: label, exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: label, exact: true }).last().click();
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

  // "Start race" in the room settings: a host action, confirmed in the platform's dialog.
  await openSettings(page, name, t, SUPERAUTORAMA);
  const start = superautoramaCatalogs[roomLocale]['superautorama.admin.startRace'];
  await hostAction(page, start);
  await expect(page.getByTestId('room-settings').getByRole('status')).toContainText(start);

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

test('an elimination race chosen in the creation form: the big screen says so and the race starts with two phones', async ({
  page,
  newContext,
  t,
  roomLocale,
}) => {
  const name = `Super Autorama Elimination E2E ${t.locale}`;
  const form = superautoramaCatalogs[roomLocale];
  const room = superautoramaCatalogs[ROOM_LOCALE];
  await openRoomAsAdmin(page, name, t, SUPERAUTORAMA, async (creation) => {
    await creation
      .getByRole('combobox', { name: form['superautorama.config.mode.title'], exact: true })
      .selectOption({ label: form['superautorama.config.mode.option.elimination'] });
  });

  const screen = await openCreatorScreen(page, name, t('admin.experience.rooms.openOwn'));
  await expect(screen.getByTestId('superautorama-phase')).toHaveText(
    room['superautorama.display.phase.lobbyElimination'],
  );
  const joinUrl = (await readQrCode(screen.getByTestId('superautorama-join').locator('svg'))) ?? '';
  const copy = { label: t('controller.join.nickname.label'), submit: t('controller.join.submit') };
  const phones: Page[] = [];
  for (const nickname of ['Ana', 'Bia']) {
    const phone = await (await newContext({ ...devices['Pixel 7'] })).newPage();
    await joinPhone(phone, joinUrl, nickname, copy);
    phones.push(phone);
  }

  await openSettings(page, name, t, SUPERAUTORAMA);
  await hostAction(page, form['superautorama.admin.startRace']);
  for (const phone of phones) {
    await expect(phone.getByTestId('superautorama-trigger')).toBeVisible();
  }
});

test('a cup built in the creation form races its rounds: the big screen and the phones show round and standings; End cup shows the podium', async ({
  page,
  newContext,
  t,
  roomLocale,
}) => {
  const name = `Super Autorama Cup E2E ${t.locale}`;
  // The form and the room settings are in the creator's language; the big screen in the room's.
  const form = superautoramaCatalogs[roomLocale];
  const room = superautoramaCatalogs[ROOM_LOCALE];
  await openRoomAsAdmin(page, name, t, SUPERAUTORAMA, async (creation) => {
    // A game for exactly five players (one per lane): the form asks for no participant limit.
    await expect(creation.getByLabel(t('admin.createRoom.maxParticipants.label'))).toHaveCount(0);
    // The cup rounds only apply to a cup: until Track is Cup the editor shows a hint, not "Add round".
    const editor = creation.getByTestId('superautorama-cup-editor');
    await expect(editor.getByTestId('superautorama-cup-idle')).toBeVisible();
    await expect(editor.getByTestId('superautorama-cup-add')).toBeHidden();
    // An option list with a default is not marked optional: it always holds a track.
    await creation
      .getByRole('combobox', { name: form['superautorama.config.trackPreset.title'], exact: true })
      .selectOption({ label: form['superautorama.config.trackPreset.option.cup'] });
    await editor.getByTestId('superautorama-cup-add').click();
    // Round 1: the figure eight with a flat crossing, where cars that meet crash.
    await editor.getByTestId('superautorama-cup-track-0').selectOption({
      label: form['superautorama.track.figure8Flat'],
    });
    // Round 2: drawn from the figure eight, its crossing switched from a bridge to flat on the board.
    await editor.getByTestId('superautorama-cup-add').click();
    await editor.getByTestId('superautorama-cup-track-1').selectOption({
      label: form['superautorama.cupEditor.drawNew'],
    });
    await editor.getByTestId('superautorama-editor-preset').selectOption('figure8');
    const crossing = editor.getByTestId('superautorama-editor-crossing');
    await expect(crossing).toHaveAttribute('aria-pressed', 'false');
    await crossing.click();
    await expect(crossing).toHaveAttribute('aria-pressed', 'true');
    await expect(crossing).toHaveAccessibleName(
      form['superautorama.editor.crossingFlat'].replace('{number}', '1'),
    );
    await expect(editor.getByTestId('superautorama-cup-summary')).toHaveAttribute(
      'data-valid',
      'true',
    );
  });

  const screen = await openCreatorScreen(page, name, t('admin.experience.rooms.openOwn'));
  await expect(screen.getByTestId('superautorama-round')).toHaveText(
    room['superautorama.display.cupRound']
      .replace('{round}', '1')
      .replace('{rounds}', '2')
      .replace('{track}', room['superautorama.track.figure8Flat']),
  );
  const joinUrl = (await readQrCode(screen.getByTestId('superautorama-join').locator('svg'))) ?? '';

  const copy = { label: t('controller.join.nickname.label'), submit: t('controller.join.submit') };
  const phone = await (await newContext({ ...devices['Pixel 7'] })).newPage();
  await joinPhone(phone, joinUrl, 'Ana', copy);
  // The standings list the player from the moment they take a lane; the phone shows the round.
  await expect(screen.getByTestId('superautorama-cup-standings')).toContainText('Ana');
  await expect(phone.getByTestId('superautorama-cup-line')).toBeVisible();

  // Start race in the room settings begins round 1.
  await openSettings(page, name, t, SUPERAUTORAMA);
  await hostAction(page, form['superautorama.admin.startRace']);
  await expect(phone.getByTestId('superautorama-trigger')).toBeVisible();

  // End cup works in the first round too: the round stops and the big screen shows the podium.
  await hostAction(page, form['superautorama.admin.endCup']);
  await expect(page.getByTestId('room-settings').getByRole('status')).toHaveText(
    form['superautorama.admin.endCup'],
  );
  const podium = await openCreatorScreen(page, name, t('admin.experience.rooms.openOwn'));
  await expect(podium.getByTestId('superautorama-phase')).toHaveAttribute('data-phase', 'podium');
});
