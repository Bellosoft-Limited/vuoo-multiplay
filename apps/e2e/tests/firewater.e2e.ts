import { devices, expect, type Locator, type Page } from '@playwright/test';
import { catalogs as firewaterCatalogs } from '@vuoo/firewater/locales';
import { createTranslator } from '@vuoo/i18n';

import { openRoomAsAdmin, readQrCode, ROOM_LOCALE, test } from './support.js';

// Fire x Water end to end (GDD §15): the creator's screen is the big screen of the running game, waiting in the game's
// lobby on the first level with the join QR Code and two empty role slots; two phones join through it, the first as
// Fire and the second as Water; "Start level" in the big screen's Game controls (a host action, one click) runs the
// 3-2-1 into play; a press on Water's phone walks it into the lava, and the server takes a heart; "Restart level" (a
// host action with its confirmation) starts the level again from its countdown with full hearts; "Pause level" freezes
// it, the big screen and the phones say the host paused it, and "Resume level" carries on; and a level's own
// Play level, chosen from Game controls' list, plays the last built-in level at once, with none of the others
// cleared; the list shows the level being played, and Previous level plays the one before it. A level made in the room form's level editor plays after the built-in ones, under its own name, and the form's Start level lists it.

const FIREWATER = 'vuoo.firewater';

/** Texts of the room screens (big screen, phones), always in the room locale. */
const rt = createTranslator(ROOM_LOCALE, firewaterCatalogs);

async function joinPhone(
  phone: Page,
  joinUrl: string,
  nickname: string,
  copy: { label: string; submit: string },
) {
  await phone.goto(joinUrl);
  await phone.getByLabel(copy.label).fill(nickname);
  await phone.getByRole('button', { name: copy.submit }).click();
  const controller = phone.getByTestId('firewater-controller');
  await expect(controller).toBeVisible();
  return controller;
}

/** From the experience page, "Open" on the user's room shows the creator's screen. */
async function openCreatorScreen(page: Page, name: string, label: string) {
  await page.goto(`/experiences/${FIREWATER}`);
  await page
    .getByRole('listitem')
    .filter({ hasText: name })
    .getByRole('link', { name: label })
    .click();
  const screen = page.getByTestId('firewater-display');
  await expect(screen).toBeVisible();
  return screen;
}

/** A role slot of the big screen's status (the visually hidden copy of the seats). */
function slot(screen: Locator, element: 'fire' | 'water') {
  return screen.getByTestId('firewater-status').locator(`li[data-element="${element}"]`);
}

/** Opens Game controls beside "back" on the creator's screen and clicks the host action `label`. */
async function hostAction(page: Page, controls: string, label: string) {
  await page.getByRole('button', { name: controls, exact: true }).click();
  await page.getByTestId('host-controls').getByRole('button', { name: label, exact: true }).click();
}

/** Opens Game controls unless open, picks `level` in Play level's list of the room's levels and plays it (ADR-0020). */
async function playLevel(
  page: Page,
  controls: string,
  admin: (key: 'firewater.admin.chooseLevel' | 'firewater.admin.playLevel') => string,
  level: string,
) {
  // Opened unless still open after a setting.
  if (!(await page.getByTestId('host-controls').isVisible())) {
    await page.getByRole('button', { name: controls, exact: true }).click();
  }
  const combobox = page.getByRole('combobox', { name: admin('firewater.admin.chooseLevel') });
  const list = page
    .getByTestId('host-controls')
    .getByTestId('host-action-choice')
    .filter({ has: combobox });
  // Picking the level plays it at once: the list has no button, and the panel stays open until Esc.
  await list.getByRole('combobox').selectOption({ label: level });
  await page.keyboard.press('Escape');
}

/** A finger on one of the phone's four touch zones, as the controls receive it. */
async function touch(phone: Page, button: string, type: 'pointerdown' | 'pointerup', id: number) {
  await phone
    .locator(`[data-button="${button}"]`)
    .dispatchEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: id === 1 });
}

test('the creator watches the lobby, two phones take Fire and Water, Start level plays, Restart level starts over and any level can be played', async ({
  page,
  newContext,
  t,
  roomLocale,
}) => {
  const name = `Fire x Water E2E ${t.locale}`;
  await openRoomAsAdmin(page, name, t, FIREWATER);

  // "Open" shows the big screen in the game's lobby: the first level, the large join QR Code and two empty slots.
  const screen = await openCreatorScreen(page, name, t('admin.experience.rooms.openOwn'));
  await expect(screen.getByTestId('firewater-phase')).toHaveAttribute('data-phase', 'lobby');
  await expect(screen.getByTestId('firewater-level')).toHaveText(
    rt('firewater.level.title', { number: 1, name: rt('firewater.level.name.firstSteps') }),
  );
  for (const element of ['fire', 'water'] as const) {
    await expect(slot(screen, element)).toContainText(rt('firewater.lobby.waitingForPlayer'));
  }
  const joinUrl = (await readQrCode(screen.getByTestId('firewater-join').locator('svg'))) ?? '';
  expect(joinUrl).toMatch(/\/\?code=[A-Z0-9]{6}$/);

  // Two sound buttons in the corner: a click lets the browser play, then the music turns off alone.
  const music = screen.getByTestId('firewater-sound-music');
  const effects = screen.getByTestId('firewater-sound-effects');
  if ((await effects.getAttribute('data-status')) === 'blocked') await effects.click();
  await expect(effects).toHaveAttribute('aria-pressed', 'true');
  await expect(music).toHaveAttribute('aria-pressed', 'true');
  await music.click();
  await expect(music).toHaveAttribute('aria-label', rt('firewater.display.musicUnmute'));
  await expect(effects).toHaveAttribute('aria-label', rt('firewater.display.effectsMute'));

  // Two phones join through the QR Code: the first is Fire, the second Water; the big screen seats them.
  const copy = { label: t('controller.join.nickname.label'), submit: t('controller.join.submit') };
  const players = [
    { nickname: 'Ana', element: 'fire' },
    { nickname: 'Bia', element: 'water' },
  ] as const;
  const phones: Page[] = [];
  for (const { nickname, element } of players) {
    const phone = await (await newContext({ ...devices['Pixel 7 landscape'] })).newPage();
    const controller = await joinPhone(phone, joinUrl, nickname, copy);
    await expect(controller).toHaveAttribute('data-element', element);
    await expect(phone.getByText(rt(`firewater.lobby.youAre.${element}`))).toBeVisible();
    await expect(slot(screen, element)).toContainText(nickname);
    await expect(slot(screen, element)).toHaveAttribute('data-online', 'true');
    phones.push(phone);
  }
  const [, water] = phones as [Page, Page];

  // "Start level" in Game controls, on the big screen itself: a host action without a confirmation runs on one click,
  // and the panel closes.
  const admin = createTranslator(roomLocale, firewaterCatalogs);
  const controls = t('admin.screen.controls');
  await hostAction(page, controls, admin('firewater.admin.startLevel'));
  await expect(page.getByTestId('host-controls')).toBeHidden();

  // The 3-2-1 leads to play: the phones show the controls, and the big screen has left the lobby.
  for (const phone of phones) {
    await expect(phone.getByTestId('firewater-controller')).toHaveAttribute(
      'data-screen',
      'playing',
      { timeout: 10_000 },
    );
  }
  await expect(screen.getByTestId('firewater-phase')).toHaveAttribute('data-phase', 'playing');
  await expect(screen.getByTestId('firewater-join-mini')).toBeVisible();
  await expect(screen.getByTestId('firewater-join')).toBeHidden();

  // Water holds right and taps Jump: it hops the low wall and walks into the lava, so the server takes a heart.
  await touch(water, 'right', 'pointerdown', 1);
  await touch(water, 'jump', 'pointerdown', 2);
  await touch(water, 'jump', 'pointerup', 2);
  await expect(water.getByText(rt('firewater.controller.respawning'))).toBeVisible();
  await touch(water, 'right', 'pointerup', 1);

  // "Restart level" in Game controls: a host action with its own confirmation copy; the level starts over with full
  // hearts.
  await hostAction(page, controls, admin('firewater.admin.restartLevel'));
  await page
    .getByRole('dialog', { name: admin('firewater.admin.restartTitle') })
    .getByRole('button', { name: admin('firewater.admin.restartConfirm'), exact: true })
    .click();
  await expect(page.getByTestId('host-controls')).toBeHidden();
  await expect(water.getByTestId('firewater-controller')).toHaveAttribute(
    'data-screen',
    /^(countdown|playing)$/,
  );
  await expect(screen.getByTestId('firewater-phase')).toHaveAttribute(
    'data-phase',
    /^(countdown|playing)$/,
  );
  await expect(screen.getByTestId('firewater-level')).toHaveText(
    rt('firewater.level.title', { number: 1, name: rt('firewater.level.name.firstSteps') }),
  );

  // "Pause level" freezes the level until "Resume level", and every screen says the host paused it.
  await hostAction(page, controls, admin('firewater.admin.pauseLevel'));
  await expect(screen.getByTestId('firewater-phase')).toHaveAttribute('data-phase', 'paused');
  await expect(screen.getByTestId('firewater-phase')).toHaveText(rt('firewater.pause.byHost'));
  for (const phone of phones) {
    await expect(phone.getByTestId('firewater-controller')).toHaveAttribute(
      'data-screen',
      'paused',
    );
    await expect(phone.getByTestId('firewater-banner')).toContainText(rt('firewater.pause.byHost'));
  }
  await hostAction(page, controls, admin('firewater.admin.resumeLevel'));
  await expect(screen.getByTestId('firewater-phase')).toHaveAttribute(
    'data-phase',
    /^(countdown|playing)$/,
  );

  // Any level from Game controls' list, without clearing the ones before it: the last built-in level starts from its
  // countdown.
  await playLevel(page, controls, admin, admin('firewater.config.startLevel.option.10'));
  await expect(page.getByTestId('host-controls')).toBeHidden();
  await expect(screen.getByTestId('firewater-level')).toHaveText(
    rt('firewater.level.title', { number: 10, name: rt('firewater.level.name.grandFinale') }),
  );
  await expect(screen.getByTestId('firewater-phase')).toHaveAttribute(
    'data-phase',
    /^(countdown|playing)$/,
  );

  // The lists show the level being played and the hearts and time in effect, the configuration's at first.
  const hostControls = page.getByTestId('host-controls');
  const levelList = hostControls.getByRole('combobox', {
    name: admin('firewater.admin.chooseLevel'),
  });
  const heartsList = hostControls.getByRole('combobox', {
    name: admin('firewater.admin.chooseHearts'),
  });
  const timeList = hostControls.getByRole('combobox', {
    name: admin('firewater.admin.chooseTime'),
  });
  await page.getByRole('button', { name: controls, exact: true }).click();
  await expect(levelList).toHaveValue('10');
  await expect(heartsList).toHaveValue('3');
  await expect(timeList).toHaveValue('180');

  // Hearts and Time are sent as soon as they are picked (no button) and take effect from the next level set up: here,
  // the level played next.
  await expect(
    hostControls.getByRole('button', { name: admin('firewater.admin.setHearts'), exact: true }),
  ).toHaveCount(0);
  await heartsList.selectOption('5');
  // The panel stays open after a setting, for the next one.
  await timeList.selectOption('60');
  await playLevel(page, controls, admin, admin('firewater.config.startLevel.option.9'));
  await expect(screen.getByTestId('firewater-level')).toHaveText(
    rt('firewater.level.title', { number: 9, name: rt('firewater.level.name.relay') }),
  );
  await page.getByRole('button', { name: controls, exact: true }).click();
  await expect(levelList).toHaveValue('9');
  await expect(heartsList).toHaveValue('5');
  await expect(timeList).toHaveValue('60');
});

test('a level made in the room form plays after the built-in ones, under its own name, from Game controls’ list', async ({
  page,
  t,
  roomLocale,
}) => {
  const name = `Fire x Water levels E2E ${t.locale}`;
  await openRoomAsAdmin(page, name, t, FIREWATER, async (creation) => {
    // Fire x Water is for exactly two players: the form asks for no participant limit.
    await expect(creation.getByLabel(t('admin.createRoom.maxParticipants.label'))).toHaveCount(0);
    // The level the room opens on, the hearts and the time limit are the host's, in Game controls: the form only has
    // the room's own levels.
    await expect(creation.getByTestId('firewater-start-level')).toHaveCount(0);
    const editor = creation.getByTestId('firewater-levels-editor');
    await editor.getByTestId('firewater-levels-add').selectOption('new');
    await editor.getByTestId('firewater-editor-name').fill('Lava Leap');

    // A lava pool in the floor, painted with a click on the board (32 × 18 tiles, 16:9, no letterbox).
    await editor.getByTestId('firewater-editor-tool-lava').click();
    const stage = editor.getByTestId('firewater-editor-stage');
    const box = await stage.boundingBox();
    if (!box) throw new Error('the board is not shown');
    const tile = box.width / 32;
    await stage.click({ position: { x: 12.5 * tile, y: 16.5 * tile } });
    await expect(editor.getByTestId('firewater-editor-status')).toHaveAttribute(
      'data-valid',
      'true',
    );
    await expect(editor.getByTestId('firewater-levels-summary')).toHaveAttribute(
      'data-valid',
      'true',
    );
  });

  // The room opens on the first built-in level; the creator's level is level 11, in Game controls' list by its name.
  const screen = await openCreatorScreen(page, name, t('admin.experience.rooms.openOwn'));
  await expect(screen.getByTestId('firewater-phase')).toHaveAttribute('data-phase', 'lobby');
  await expect(screen.getByTestId('firewater-level')).toHaveText(
    rt('firewater.level.title', { number: 1, name: rt('firewater.level.name.firstSteps') }),
  );
  // The creator's screen and its controls are in the creator's language; the big screen in the room's.
  const admin = createTranslator(roomLocale, firewaterCatalogs);
  await playLevel(
    page,
    t('admin.screen.controls'),
    admin,
    admin('firewater.level.title', { number: 11, name: 'Lava Leap' }),
  );
  await expect(page.getByTestId('host-controls')).toBeHidden();
  // Nobody has joined, so the level waits in its lobby.
  await expect(screen.getByTestId('firewater-level')).toHaveText(
    rt('firewater.level.title', { number: 11, name: 'Lava Leap' }),
  );
  await expect(screen.getByTestId('firewater-phase')).toHaveAttribute('data-phase', 'lobby');
});
