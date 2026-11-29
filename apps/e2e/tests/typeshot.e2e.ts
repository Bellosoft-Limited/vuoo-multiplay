import { devices, expect, type Page } from '@playwright/test';
import {
  COUNTDOWN_MS,
  FIRST_SPAWN_MS,
  PT_BR_REPERTOIRE,
  buildSchedule,
  typeshotConfigurationSchema,
  typeshotPrivateStateSchema,
} from '@vuoo/typeshot';

import { GAME, openRoomAsAdmin, openSettings, readQrCode, test } from './support.js';

// (ADR-0008): TypeShot end to end. The creator's screen is the big screen of the running game, with the
// join QR Code; phones join through it and play; a destroyed word scores on the big screen's ranking; "New round" in
// the room settings resets the ranking. The phone renders the falling words on a canvas, so the test reads the round
// seed from the phone's realtime messages and builds the same schedule the server uses to know which word to type.

/** Seeds the phone received for its rounds, read from `experience.participant_state.updated`. */
async function watchSeeds(phone: Page): Promise<number[]> {
  const seeds: number[] = [];
  await phone.routeWebSocket('**/realtime', (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => {
      socket.send(message);
      if (typeof message !== 'string') return;
      const parsed = JSON.parse(message) as { type?: string; payload?: { state?: unknown } };
      if (parsed.type !== 'experience.participant_state.updated') return;
      const state = typeshotPrivateStateSchema.safeParse(parsed.payload?.state);
      const seed = state.success ? state.data.round?.seed : undefined;
      if (seed !== undefined && !seeds.includes(seed)) seeds.push(seed);
    });
  });
  return seeds;
}

async function joinPhone(
  phone: Page,
  joinUrl: string,
  nickname: string,
  copy: { label: string; submit: string },
) {
  await phone.goto(joinUrl);
  await phone.getByLabel(copy.label).fill(nickname);
  await phone.getByRole('button', { name: copy.submit }).click();
  await expect(phone.getByTestId('typeshot-controller')).toBeVisible();
}

/** From the experience page, "Open" on the user's room shows the creator's screen. */
async function openCreatorScreen(page: Page, name: string, label: string) {
  await page.goto(`/experiences/${GAME}`);
  await page
    .getByRole('listitem')
    .filter({ hasText: name })
    .getByRole('link', { name: label })
    .click();
  const screen = page.getByTestId('typeshot-display');
  await expect(screen).toBeVisible();
  return screen;
}

test('the creator watches the big screen, phones join by its QR Code, a word scores, New round resets', async ({
  page,
  newContext,
  t,
  rt,
}) => {
  const name = `TypeShot E2E ${t.locale}`;
  await openRoomAsAdmin(page, name, t);

  // "Open" shows the creator's screen: the big screen of the running game, with the join QR Code.
  const screen = await openCreatorScreen(page, name, t('admin.experience.rooms.openOwn'));
  const joinUrl = (await readQrCode(page.getByTestId('typeshot-join').locator('svg'))) ?? '';
  expect(joinUrl).toMatch(/\/\?code=[A-Z0-9]{6}$/);

  // Two phones join through the QR Code; the big screen lists them.
  const copy = { label: t('controller.join.nickname.label'), submit: t('controller.join.submit') };
  const ana = await (await newContext({ ...devices['Pixel 7'] })).newPage();
  const seeds = await watchSeeds(ana);
  await joinPhone(ana, joinUrl, 'Ana', copy);
  const bia = await (await newContext({ ...devices['Pixel 7'] })).newPage();
  await joinPhone(bia, joinUrl, 'Bia', copy);
  const ranking = screen.getByRole('list', { name: rt('typeshot.display.rankingTitle') });
  const anaRow = ranking.getByRole('listitem').filter({ hasText: 'Ana' });
  await expect(anaRow).toBeVisible();
  await expect(ranking.getByRole('listitem').filter({ hasText: 'Bia' })).toBeVisible();

  // Ana plays: the first word of her round appears after the countdown; typing it destroys it.
  await ana.getByRole('button', { name: rt('typeshot.controller.start') }).click();
  await expect.poll(() => seeds.length).toBeGreaterThan(0);
  const schedule = buildSchedule(
    seeds[0] ?? 0,
    { wordsPerGame: typeshotConfigurationSchema.parse({}).wordsPerGame },
    PT_BR_REPERTOIRE,
  );
  const word = schedule.words[0]?.word ?? '';
  await ana.waitForTimeout(Math.max(COUNTDOWN_MS, FIRST_SPAWN_MS) + 600);
  await ana.keyboard.type(word, { delay: 60 });

  // The server replays the keys: the word scores on the big screen's ranking and in the latest words.
  // "0 pts" exactly: not the end of "60 pts".
  const zero = new RegExp(
    `(?<!\\d)${rt('typeshot.display.points', { score: '0' }).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
  );
  await expect(anaRow).not.toContainText(zero, { timeout: 10_000 });
  await expect(screen.getByText(word, { exact: true }).first()).toBeVisible();

  // "New round" in the room settings resets the ranking.
  await openSettings(page, name, t);
  const settings = page.getByTestId('room-settings');
  await settings.getByRole('button', { name: t('typeshot.admin.newRound') }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: t('typeshot.admin.confirm') })
    .click();
  await expect(settings.getByRole('status')).toContainText(t('typeshot.admin.newRound'));
  const again = await openCreatorScreen(page, name, t('admin.experience.rooms.openOwn'));
  await expect(
    again
      .getByRole('list', { name: rt('typeshot.display.rankingTitle') })
      .getByRole('listitem')
      .filter({ hasText: 'Ana' }),
  ).toContainText(zero);
});
