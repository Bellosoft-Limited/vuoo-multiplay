import { expect, type BrowserContext, type Page } from '@playwright/test';
import type { Translator } from '@vuoo/i18n';

import { openRoomAsAdmin, openSettings, readQrCode, test, WEB_URL } from './support.js';

// Tic-Tac-Crazy end to end (no big screen): the creator opens the room and joins it as a player through the link
// (the owner's join also carries host rights), a second player joins, both pick a side and the creator starts the
// match from the room settings.

const GAME_KEY = 'vuoo.tictaccrazy';

/** The lobby says the room is ready: the host sees a short line, the others a longer one. */
const readyText = (rt: Translator): RegExp => {
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(
    `^(${escape(rt('tictaccrazy.lobby.readyShort'))}|${escape(rt('tictaccrazy.lobby.ready'))})$`,
  );
};

interface JoinCopy {
  label: string;
  submit: string;
}

async function joinAs(page: Page, joinUrl: string, nickname: string, copy: JoinCopy) {
  await page.goto(joinUrl);
  await page.getByLabel(copy.label).fill(nickname);
  await page.getByRole('button', { name: copy.submit }).click();
  await expect(page.getByTestId('tictaccrazy-controller')).toBeVisible();
}

interface Fixtures {
  page: Page;
  newContext: () => Promise<BrowserContext>;
  t: Translator;
  rt: Translator;
}

/** The host action in the room settings starts the match (the platform asks to confirm); the server draws who opens. */
async function hostStart(page: Page, name: string, t: Translator) {
  await openSettings(page, name, t, GAME_KEY);
  await page
    .getByTestId('room-settings')
    .getByRole('button', { name: t('tictaccrazy.host.start'), exact: true })
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: t('tictaccrazy.host.start'), exact: true })
    .last()
    .click();
}

/** Ana (the creator, first seat, so the game host) and Bia join and pick sides: X and O. */
async function joinAndPickSides({ page, newContext, t, rt }: Fixtures, scenario: string) {
  const name = `Tic-Tac-Crazy E2E ${scenario} ${t.locale}`;
  const { code } = await openRoomAsAdmin(page, name, t, GAME_KEY);
  const joinUrl = `${WEB_URL}/?code=${code}`;
  const copy = { label: t('controller.join.nickname.label'), submit: t('controller.join.submit') };

  // The creator plays too: a second tab of the same session joins with the owner's cookie, so it also has host rights.
  const ana = await page.context().newPage();
  await joinAs(ana, joinUrl, 'Ana', copy);
  const bia = await (await newContext()).newPage();
  await joinAs(bia, joinUrl, 'Bia', copy);

  // Lobby: nobody can start before both sides have a player.
  await expect(ana.getByText(rt('tictaccrazy.lobby.NOT_ENOUGH_PLAYERS'))).toBeVisible();
  await ana
    .getByRole('button', { name: rt('tictaccrazy.lobby.join') })
    .first()
    .click();
  await bia
    .getByRole('button', { name: rt('tictaccrazy.lobby.join') })
    .nth(1)
    .click();
  await expect(ana.getByText(readyText(rt))).toBeVisible();
  await expect(bia.getByText(readyText(rt))).toBeVisible();

  return { ana, bia, name };
}

/** Ana and Bia join, pick sides and the creator starts the match from the room settings. */
async function startMatch(fixtures: Fixtures, scenario: string) {
  const { page, t, rt } = fixtures;
  const { ana, bia, name } = await joinAndPickSides(fixtures, scenario);
  await hostStart(page, name, t);
  const yourTurn = rt('tictaccrazy.game.yourTurn');
  const hasTurn = async (screen: Page) => await screen.getByText(yourTurn).isVisible();
  await expect.poll(async () => (await hasTurn(ana)) || (await hasTurn(bia))).toBe(true);
  const mover = (await hasTurn(ana)) ? ana : bia;
  const other = mover === ana ? bia : ana;
  return { ana, bia, mover, other, yourTurn };
}

test('two players pick sides, the creator starts, and a move shows on both screens', async ({
  page,
  newContext,
  t,
  rt,
}) => {
  const { ana, bia, mover, other, yourTurn } = await startMatch(
    { page, newContext, t, rt },
    'move',
  );

  // The player of the turn pushes in from the left of row 1; both screens show the mark and the turn passes.
  await mover
    .getByRole('button', { name: rt('tictaccrazy.game.edge.left', { number: 1 }) })
    .click();
  for (const screen of [ana, bia]) {
    await expect(screen.locator('[data-cell="0"]')).toHaveText(/^[XO]$/);
  }
  await expect(other.getByText(yourTurn)).toBeVisible();
  await expect(mover.getByText(yourTurn)).toBeHidden();
});

test('a move chosen with mouse and keyboard: the cursor selects, the arrows move the mark, Enter confirms', async ({
  page,
  newContext,
  t,
  rt,
}) => {
  const { ana, bia, mover, other, yourTurn } = await startMatch(
    { page, newContext, t, rt },
    'keyboard',
  );

  // The cursor over the second entry of the top edge selects it; one arrow moves the mark to the third; Enter pushes.
  // (The cursor may already rest over an entry from an earlier click, so the test hovers a known one first.)
  await mover.getByRole('button', { name: rt('tictaccrazy.game.edge.top', { number: 2 }) }).hover();
  const selected = mover.locator('button.vm-selected');
  await expect(selected).toHaveAttribute('data-index', '1');
  await mover.keyboard.press('ArrowRight');
  await expect(selected).toHaveAttribute('data-edge', 'top');
  await expect(selected).toHaveAttribute('data-index', '2');
  await mover.keyboard.press('Enter');
  for (const screen of [ana, bia]) {
    await expect(screen.locator('[data-cell="2"]')).toHaveText(/^[XO]$/);
  }
  await expect(other.getByText(yourTurn)).toBeVisible();
  // Out of turn the same keys do nothing.
  await mover.keyboard.press('ArrowRight');
  await expect(selected).toHaveCount(0);
});

test('the first player is the game host: starts, restarts and goes back from the game page; Space confirms', async ({
  page,
  newContext,
  t,
  rt,
}) => {
  const { ana, bia } = await joinAndPickSides({ page, newContext, t, rt }, 'host');
  const yourTurn = rt('tictaccrazy.game.yourTurn');
  const startMatchButton = rt('tictaccrazy.lobby.start');

  // Only the first player has Start match, and no one needs the room settings.
  await expect(bia.getByRole('button', { name: startMatchButton })).toHaveCount(0);
  await ana.getByRole('button', { name: startMatchButton }).click();
  await expect(
    ana.getByText(yourTurn).or(ana.getByText(rt('tictaccrazy.game.turnOf', { nickname: 'Bia' }))),
  ).toBeVisible();
  const hasTurn = async (screen: Page) => await screen.getByText(yourTurn).isVisible();
  const mover = (await hasTurn(ana)) ? ana : bia;

  // Space confirms the selected entry, like Enter.
  await mover.getByRole('button', { name: rt('tictaccrazy.game.edge.top', { number: 1 }) }).hover();
  await mover.keyboard.press('Space');
  await expect(ana.locator('[data-cell="0"]')).toHaveText(/^[XO]$/);
  await expect(bia.getByRole('button', { name: rt('tictaccrazy.host.restart') })).toHaveCount(0);

  // The host restarts from the host menu: same sides, empty board, a fresh match. The game's own dialog asks to confirm.
  await ana.getByText(rt('tictaccrazy.host.menu'), { exact: true }).click();
  await ana.getByRole('button', { name: rt('tictaccrazy.host.restart') }).click();
  await ana
    .getByRole('alertdialog')
    .getByRole('button', { name: rt('tictaccrazy.host.restartConfirm') })
    .click();
  // A pointer left over an entry would show the move preview in cell 0: park both away from the board.
  await ana.mouse.move(0, 0);
  await bia.mouse.move(0, 0);
  await expect(ana.locator('[data-cell="0"]')).toHaveText('');
  await expect(bia.locator('[data-cell="0"]')).toHaveText('');
  await expect(ana.locator('.vm-team-panel-X .vm-roster li', { hasText: 'Ana' })).toBeVisible();

  // And goes back to the lobby, where Start match is waiting again. The menu closed after the choice.
  await ana.getByText(rt('tictaccrazy.host.menu'), { exact: true }).click();
  await ana.getByRole('button', { name: rt('tictaccrazy.host.backToLobby') }).click();
  await ana
    .getByRole('alertdialog')
    .getByRole('button', { name: rt('tictaccrazy.host.backToLobbyConfirm') })
    .click();
  await expect(ana.getByRole('button', { name: startMatchButton })).toBeVisible();
  await expect(bia.getByText(readyText(rt))).toBeVisible();
});

test('a player who does not move in 20 seconds loses the turn', async ({
  page,
  newContext,
  t,
  rt,
}) => {
  test.setTimeout(90_000);
  const { mover, other, yourTurn } = await startMatch({ page, newContext, t, rt }, 'timeout');

  // The countdown is on screen, then the server passes the turn by itself and the board stays empty.
  await expect(mover.getByRole('timer')).toBeVisible();
  await expect(other.getByText(yourTurn)).toBeVisible({ timeout: 30_000 });
  await expect(mover.getByText(yourTurn)).toBeHidden();
  await expect(mover.locator('[data-cell="0"]')).toHaveText('');
});

test('four players: unbalanced sides block the start, then two pairs take turns A, B, A, B', async ({
  page,
  newContext,
  t,
  rt,
}) => {
  const name = `Tic-Tac-Crazy E2E pairs ${t.locale}`;
  const { code } = await openRoomAsAdmin(page, name, t, GAME_KEY);
  const joinUrl = `${WEB_URL}/?code=${code}`;
  const copy = { label: t('controller.join.nickname.label'), submit: t('controller.join.submit') };
  const join = rt('tictaccrazy.lobby.join');

  // Seat order is join order: Ana (the creator) 0, Bia 1, Caio 2, Duda 3.
  const ana = await page.context().newPage();
  await joinAs(ana, joinUrl, 'Ana', copy);
  const others: Record<string, Page> = {};
  for (const nickname of ['Bia', 'Caio', 'Duda']) {
    others[nickname] = await (await newContext()).newPage();
    await joinAs(others[nickname], joinUrl, nickname, copy);
  }
  const bia = others['Bia'] as Page;
  const caio = others['Caio'] as Page;
  const duda = others['Duda'] as Page;
  const teamX = (screen: Page) => screen.getByRole('button', { name: join }).first();
  const teamO = (screen: Page) => screen.getByRole('button', { name: join }).nth(1);

  // Three on X and one on O: a side may take a third player, but the match cannot start.
  for (const screen of [ana, caio, duda]) await teamX(screen).click();
  await teamO(bia).click();
  await expect(ana.getByText(rt('tictaccrazy.lobby.UNBALANCED_SIDES'))).toBeVisible();

  // Duda moves to O: two against two, ready.
  await teamO(duda).click();
  for (const screen of [ana, bia, caio, duda]) {
    await expect(screen.getByText(readyText(rt))).toBeVisible();
  }

  await hostStart(page, name, t);
  const screens = { Ana: ana, Bia: bia, Caio: caio, Duda: duda };
  const yourTurn = rt('tictaccrazy.game.yourTurn');
  const hasTurn = async (screen: Page) => await screen.getByText(yourTurn).isVisible();
  await expect
    .poll(async () => (await Promise.all(Object.values(screens).map(hasTurn))).includes(true))
    .toBe(true);

  // Whoever opens, the teams alternate and each team's players take turns in seat order.
  const opensWithX = await hasTurn(ana);
  const order = opensWithX ? ['Ana', 'Bia', 'Caio', 'Duda'] : ['Bia', 'Ana', 'Duda', 'Caio'];

  // The partner of the player of the turn points at an entry: the mover and the partner see it, the rivals do not.
  const [firstMover, partner, rivals] = opensWithX
    ? [ana, caio, [bia, duda]]
    : [bia, duda, [ana, caio]];
  await partner
    .getByRole('button', { name: rt('tictaccrazy.game.edge.left', { number: 3 }) })
    .click();
  for (const screen of [firstMover, partner]) {
    await expect(screen.locator('.vm-hint')).toHaveCount(1);
  }
  for (const screen of rivals) await expect(screen.locator('.vm-hint')).toHaveCount(0);
  for (const [move, nickname] of order.entries()) {
    const mover = screens[nickname as keyof typeof screens];
    await expect(mover.getByText(yourTurn)).toBeVisible();
    for (const [other, screen] of Object.entries(screens)) {
      if (other !== nickname) await expect(screen.getByText(yourTurn)).toBeHidden();
    }
    await mover
      .getByRole('button', { name: rt('tictaccrazy.game.edge.left', { number: move + 1 }) })
      .click();
    await expect(mover.locator(`[data-cell="${String(move * 4)}"]`)).toHaveText(/^[XO]$/);
  }
  // The hint went away with the turn.
  for (const screen of Object.values(screens))
    await expect(screen.locator('.vm-hint')).toHaveCount(0);
});

test('best of 3: the host picks the mode, the other team opens each next match and two wins take the series', async ({
  page,
  newContext,
  t,
  rt,
}) => {
  const fixtures = { page, newContext, t, rt };
  const { ana, bia, name } = await joinAndPickSides(fixtures, 'series');
  // Ana is the game host and plays X; Bia plays O.
  await ana.getByRole('button', { name: rt('tictaccrazy.lobby.mode.bestOf3') }).click();
  await expect(bia.locator('.vm-summary')).toContainText(rt('tictaccrazy.lobby.mode.bestOf3'));
  await hostStart(page, name, t);

  const yourTurn = rt('tictaccrazy.game.yourTurn');
  const edge = (side: string, number: number) => rt(`tictaccrazy.game.edge.${side}`, { number });
  const losing = [
    ['left', 4],
    ['right', 4],
    ['bottom', 2],
    ['right', 3],
  ] as const;
  const teamOf = (screen: Page) => (screen === ana ? 'X' : 'O');

  /** The opener fills row 1 while the other player pushes marks that never line up. */
  async function winAsOpener(opener: Page, other: Page) {
    await expect(opener.getByText(yourTurn)).toBeVisible();
    for (let at = 0; at < 4; at += 1) {
      // No team may push the same entry three times in a row, so the opener alternates the sides of row 1.
      await opener.getByRole('button', { name: edge(at % 2 ? 'right' : 'left', 1) }).click();
      // The fourth push wins the match: nobody answers it.
      const answer = losing[at];
      if (!answer || at === 3) break;
      await expect(other.getByText(yourTurn)).toBeVisible();
      await other.getByRole('button', { name: edge(answer[0], answer[1]) }).click();
      await expect(opener.getByText(yourTurn)).toBeVisible();
    }
  }

  const whoOpens = async () => {
    await expect
      .poll(
        async () =>
          (await ana.getByText(yourTurn).isVisible()) ||
          (await bia.getByText(yourTurn).isVisible()),
      )
      .toBe(true);
    return (await ana.getByText(yourTurn).isVisible()) ? ana : bia;
  };
  const nextMatchButton = rt('tictaccrazy.host.nextMatch');

  // Match 1: whoever opens wins it.
  const first = await whoOpens();
  const second = first === ana ? bia : ana;
  await winAsOpener(first, second);
  const team = (screen: Page) => ({ team: teamOf(screen) });
  for (const screen of [ana, bia]) {
    await expect(screen.getByText(rt('tictaccrazy.game.matchWin', team(first)))).toBeVisible();
    await expect(screen.locator('.vm-score')).toHaveAttribute(
      'aria-label',
      first === ana ? 'X 1 × 0 O' : 'X 0 × 1 O',
    );
  }
  await expect(bia.getByRole('button', { name: nextMatchButton })).toHaveCount(0);

  // Match 2: the other team opens and wins it: 1 x 1.
  await ana.getByRole('button', { name: nextMatchButton }).click();
  await winAsOpener(second, first);
  await expect(ana.locator('.vm-score')).toHaveAttribute('aria-label', 'X 1 × 1 O');

  // Match 3: the first team opens again and wins the series.
  await ana.getByRole('button', { name: nextMatchButton }).click();
  await winAsOpener(first, second);
  for (const screen of [ana, bia]) {
    await expect(screen.getByText(rt('tictaccrazy.game.seriesWin', team(first)))).toBeVisible();
  }
  await expect(ana.getByRole('button', { name: nextMatchButton })).toHaveCount(0);
});

test('board size: the host picks 3 x 3, everyone sees it and three in a row win', async ({
  page,
  newContext,
  t,
  rt,
}) => {
  const { ana, bia, name } = await joinAndPickSides({ page, newContext, t, rt }, 'size');
  await ana.getByRole('button', { name: '3 × 3' }).click();
  await expect(
    bia.getByText(rt('tictaccrazy.lobby.size.description', { length: 3 })),
  ).toBeVisible();
  await hostStart(page, name, t);

  const yourTurn = rt('tictaccrazy.game.yourTurn');
  await expect
    .poll(
      async () =>
        (await ana.getByText(yourTurn).isVisible()) || (await bia.getByText(yourTurn).isVisible()),
    )
    .toBe(true);
  const opener = (await ana.getByText(yourTurn).isVisible()) ? ana : bia;
  const other = opener === ana ? bia : ana;
  for (const screen of [ana, bia]) {
    await expect(screen.locator('[data-cell]')).toHaveCount(9);
  }

  // The opener fills row 1 with three pushes; the other player pushes into row 3 and never lines up.
  const edge = (side: string, number: number) => rt(`tictaccrazy.game.edge.${side}`, { number });
  await opener.getByRole('button', { name: edge('left', 1) }).click();
  await expect(other.getByText(yourTurn)).toBeVisible();
  await other.getByRole('button', { name: edge('left', 3) }).click();
  await expect(opener.getByText(yourTurn)).toBeVisible();
  await opener.getByRole('button', { name: edge('right', 1) }).click();
  await expect(other.getByText(yourTurn)).toBeVisible();
  await other.getByRole('button', { name: edge('right', 3) }).click();
  await expect(opener.getByText(yourTurn)).toBeVisible();
  await opener.getByRole('button', { name: edge('left', 1) }).click();
  const team = opener === ana ? 'X' : 'O';
  for (const screen of [ana, bia]) {
    await expect(screen.getByText(rt('tictaccrazy.game.win', { team }))).toBeVisible();
  }
});

test('move preview: each player turns their own preview off without affecting the other', async ({
  page,
  newContext,
  t,
  rt,
}) => {
  const { mover, other } = await startMatch({ page, newContext, t, rt }, 'preview');
  const entry = rt('tictaccrazy.game.edge.left', { number: 2 });
  const preview = '[class*="vm-preview-"]';

  // On by default: choosing an entry shows the faded mark where the piece will land.
  await mover.getByRole('button', { name: entry }).hover();
  await expect(mover.locator(preview)).toHaveCount(1);

  // Off for the mover only: the faded mark and the line highlight go.
  const switchName = rt('tictaccrazy.game.preview');
  await mover.getByRole('switch', { name: switchName }).click();
  await expect(mover.getByRole('switch', { name: switchName })).toHaveAttribute(
    'aria-checked',
    'false',
  );
  await expect(mover.locator(preview)).toHaveCount(0);
  await expect(mover.locator('.vm-line')).toHaveCount(0);
  // Choosing an entry again highlights it, with no faded mark and no line highlight.
  await mover.getByRole('button', { name: entry }).hover();
  await expect(mover.getByRole('button', { name: entry })).toHaveClass(/vm-selected/);
  await expect(mover.locator(preview)).toHaveCount(0);
  await expect(mover.locator('.vm-line')).toHaveCount(0);

  // The other player still has it on.
  await expect(other.getByRole('switch', { name: switchName })).toHaveAttribute(
    'aria-checked',
    'true',
  );
});

test('sliding push: the host picks it and the mark travels to the last free cell on both screens', async ({
  page,
  newContext,
  t,
  rt,
}) => {
  const { ana, bia, name } = await joinAndPickSides({ page, newContext, t, rt }, 'sliding');
  await ana.getByRole('button', { name: rt('tictaccrazy.lobby.push.sliding') }).click();
  await expect(bia.locator('.vm-summary')).toContainText(rt('tictaccrazy.lobby.push.sliding'));
  await hostStart(page, name, t);

  const yourTurn = rt('tictaccrazy.game.yourTurn');
  await expect
    .poll(
      async () =>
        (await ana.getByText(yourTurn).isVisible()) || (await bia.getByText(yourTurn).isVisible()),
    )
    .toBe(true);
  const mover = (await ana.getByText(yourTurn).isVisible()) ? ana : bia;
  await mover
    .getByRole('button', { name: rt('tictaccrazy.game.edge.left', { number: 1 }) })
    .click();
  for (const screen of [ana, bia]) {
    await expect(screen.locator('[data-cell="3"]')).toHaveText(/^[XO]$/);
    await expect(screen.locator('[data-cell="0"]')).toHaveText('');
  }
});

test('move limit: the host sets 6 moves, the counter runs down and equal marks end in a draw', async ({
  page,
  newContext,
  t,
  rt,
}) => {
  const { ana, bia, name } = await joinAndPickSides({ page, newContext, t, rt }, 'limit');
  await ana.getByRole('button', { name: rt('tictaccrazy.lobby.limit.on'), exact: true }).click();
  const fewer = ana.getByRole('button', { name: rt('tictaccrazy.lobby.limit.decrease') });
  await fewer.click();
  await expect(fewer).toBeEnabled();
  await fewer.click();
  await expect(fewer).toBeDisabled();
  await expect(bia.locator('.vm-summary')).toContainText(
    rt('tictaccrazy.lobby.limit.summary', { limit: 6 }),
  );
  await hostStart(page, name, t);

  const yourTurn = rt('tictaccrazy.game.yourTurn');
  await expect
    .poll(
      async () =>
        (await ana.getByText(yourTurn).isVisible()) || (await bia.getByText(yourTurn).isVisible()),
    )
    .toBe(true);
  const opener = (await ana.getByText(yourTurn).isVisible()) ? ana : bia;
  const other = opener === ana ? bia : ana;
  await expect(ana.locator('.vm-moves')).toHaveAttribute(
    'aria-label',
    rt('tictaccrazy.game.movesLeft', { x: 6, o: 6 }),
  );

  // Each team pushes six times into row 1 from opposite sides: the row ends two against two, never four in line.
  // Rows 1 and 2 alternate, so no team pushes the same entry three times in a row.
  const edge = (side: string, number: number) => rt(`tictaccrazy.game.edge.${side}`, { number });
  for (let round = 0; round < 6; round += 1) {
    await expect(opener.getByText(yourTurn)).toBeVisible();
    await opener.getByRole('button', { name: edge('left', (round % 2) + 1) }).click();
    await expect(other.getByText(yourTurn)).toBeVisible();
    await other.getByRole('button', { name: edge('right', (round % 2) + 1) }).click();
  }
  for (const screen of [ana, bia]) {
    await expect(screen.getByText(rt('tictaccrazy.game.draw'))).toBeVisible();
  }
});

test('fast turns: the host picks 5 seconds, everyone sees it and the countdown follows the new time', async ({
  page,
  newContext,
  t,
  rt,
}) => {
  const { ana, bia, name } = await joinAndPickSides({ page, newContext, t, rt }, 'fast');
  await ana.getByRole('button', { name: rt('tictaccrazy.lobby.time.fast'), exact: true }).click();
  await ana
    .getByRole('button', { name: rt('tictaccrazy.lobby.time.seconds.option', { seconds: 5 }) })
    .click();
  await expect(bia.locator('.vm-summary')).toContainText(
    rt('tictaccrazy.lobby.time.summary', { seconds: 5 }),
  );
  await hostStart(page, name, t);

  // The whole move lasts at most 5 seconds, against the 20 of a normal turn.
  for (const screen of [ana, bia]) {
    await expect(screen.getByRole('timer')).toHaveText(new RegExp(`\\b[1-5]\\b`));
  }
});

test('bot: one person adds a bot to the other side, starts alone and the bot answers a move', async ({
  page,
  t,
  rt,
}) => {
  const name = `Tic-Tac-Crazy E2E bot ${t.locale}`;
  const { code } = await openRoomAsAdmin(page, name, t, GAME_KEY);
  const copy = { label: t('controller.join.nickname.label'), submit: t('controller.join.submit') };
  const ana = await page.context().newPage();
  await joinAs(ana, `${WEB_URL}/?code=${code}`, 'Ana', copy);
  await ana
    .getByRole('button', { name: rt('tictaccrazy.lobby.join') })
    .first()
    .click();
  await expect(ana.getByText(rt('tictaccrazy.lobby.NOT_ENOUGH_PLAYERS'))).toBeVisible();

  await ana
    .getByRole('button', { name: rt('tictaccrazy.lobby.bot.add') })
    .nth(1)
    .click();
  await expect(ana.getByText(rt('tictaccrazy.lobby.bot.label'))).toBeVisible();
  await expect(ana.getByText(readyText(rt))).toBeVisible();
  // The bot starts at the normal level; the host can pick another.
  const level = (key: string) =>
    ana
      .locator('.vm-bot-level')
      .getByRole('button', { name: rt(`tictaccrazy.lobby.bot.level.${key}`), exact: true });
  await expect(level('normal')).toHaveAttribute('aria-pressed', 'true');
  await level('hard').click();
  await expect(level('hard')).toHaveAttribute('aria-pressed', 'true');
  await expect(level('normal')).toHaveAttribute('aria-pressed', 'false');
  await hostStart(page, name, t);

  // The bot thinks for 1 to 2 seconds, so Ana's turn comes back on its own after she pushes.
  const yourTurn = rt('tictaccrazy.game.yourTurn');
  const edge = rt('tictaccrazy.game.edge.left', { number: 1 });
  await expect(ana.getByText(yourTurn)).toBeVisible({ timeout: 10_000 });
  await ana.getByRole('button', { name: edge }).click();
  await expect(ana.getByText(yourTurn)).toBeHidden();
  await expect(ana.getByText(yourTurn)).toBeVisible({ timeout: 10_000 });
  await expect
    .poll(async () => await ana.locator('[data-cell]:not(:empty)').count())
    .toBeGreaterThanOrEqual(2);
});

test('three lost turns in a row end the match and send everyone back to the lobby with a notice', async ({
  page,
  newContext,
  t,
  rt,
}) => {
  test.setTimeout(90_000);
  const { ana, bia, name } = await joinAndPickSides({ page, newContext, t, rt }, 'abandon');
  // Fast turns of 3 seconds make the three losses take about ten seconds instead of a minute.
  await ana.getByRole('button', { name: rt('tictaccrazy.lobby.time.fast'), exact: true }).click();
  await ana
    .getByRole('button', { name: rt('tictaccrazy.lobby.time.seconds.option', { seconds: 3 }) })
    .click();
  await hostStart(page, name, t);
  await expect(ana.getByRole('timer')).toBeVisible();

  for (const screen of [ana, bia]) {
    await expect(screen.getByText(rt('tictaccrazy.lobby.notice.INACTIVITY'))).toBeVisible({
      timeout: 30_000,
    });
    await expect(screen.locator('[data-cell]')).toHaveCount(0);
  }
  await expect(ana.getByRole('button', { name: rt('tictaccrazy.lobby.start') })).toBeVisible();
});

test('the result screen goes back to the lobby by itself after 30 seconds', async ({
  page,
  newContext,
  t,
  rt,
}) => {
  test.setTimeout(120_000);
  const { ana, bia, name } = await joinAndPickSides({ page, newContext, t, rt }, 'return');
  await ana.getByRole('button', { name: '3 × 3' }).click();
  await hostStart(page, name, t);

  const yourTurn = rt('tictaccrazy.game.yourTurn');
  await expect
    .poll(
      async () =>
        (await ana.getByText(yourTurn).isVisible()) || (await bia.getByText(yourTurn).isVisible()),
    )
    .toBe(true);
  const opener = (await ana.getByText(yourTurn).isVisible()) ? ana : bia;
  const other = opener === ana ? bia : ana;
  const edge = (side: string, number: number) => rt(`tictaccrazy.game.edge.${side}`, { number });
  // Three in a row on 3 x 3: the opener fills row 1, the other player pushes into row 3 and never lines up.
  const plays: [Page, string, number][] = [
    [opener, 'left', 1],
    [other, 'left', 3],
    [opener, 'right', 1],
    [other, 'right', 3],
    [opener, 'left', 1],
  ];
  for (const [screen, side, number] of plays) {
    await expect(screen.getByText(yourTurn)).toBeVisible();
    await screen.getByRole('button', { name: edge(side, number) }).click();
  }
  const team = opener === ana ? 'X' : 'O';
  for (const screen of [ana, bia]) {
    await expect(screen.getByText(rt('tictaccrazy.game.win', { team }))).toBeVisible();
  }

  // Nobody touches anything: the server leaves the result by itself after 30 seconds and the sides are kept.
  // The start button is matched exactly: "Restart match" on the result screen contains the same words.
  const start = rt('tictaccrazy.lobby.start');
  await expect(ana.getByRole('button', { name: start, exact: true })).toBeVisible({
    timeout: 45_000,
  });
  await expect(bia.getByText(readyText(rt))).toBeVisible();
  await expect(ana.locator('[data-cell]')).toHaveCount(0);
});

test('sound effects: a move is heard on both screens and muting silences only that screen', async ({
  page,
  newContext,
  t,
  rt,
}) => {
  const { ana, bia, mover, other, yourTurn } = await startMatch(
    { page, newContext, t, rt },
    'sound',
  );
  // Count the notes each screen asks the browser to play, without needing to hear them.
  const spy = () => {
    const Original = window.AudioContext;
    const counted = window as unknown as { tones: number };
    counted.tones = 0;
    window.AudioContext = class extends Original {
      override createOscillator() {
        counted.tones += 1;
        return super.createOscillator();
      }
    };
  };
  const tones = async (screen: Page) =>
    await screen.evaluate(() => (window as unknown as { tones: number }).tones);
  await ana.evaluate(spy);
  await bia.evaluate(spy);

  const edge = rt('tictaccrazy.game.edge.left', { number: 1 });
  await mover.getByRole('button', { name: edge }).click();
  await expect.poll(async () => await tones(ana)).toBeGreaterThan(0);
  await expect.poll(async () => await tones(bia)).toBeGreaterThan(0);

  // The other player mutes their screen and moves: the first screen hears it, the muted one does not.
  await other.getByRole('switch', { name: rt('tictaccrazy.game.sound') }).click();
  await expect(other.getByRole('switch', { name: rt('tictaccrazy.game.sound') })).toHaveAttribute(
    'aria-checked',
    'false',
  );
  await expect(other.getByText(yourTurn)).toBeVisible();
  const before = { mover: await tones(mover), other: await tones(other) };
  await other
    .getByRole('button', { name: rt('tictaccrazy.game.edge.left', { number: 2 }) })
    .click();
  await expect.poll(async () => await tones(mover)).toBeGreaterThan(before.mover);
  expect(await tones(other)).toBe(before.other);
});

test('ghost: the host picks it, marks go into cells, the oldest vanishes and a line wins', async ({
  page,
  newContext,
  t,
  rt,
}) => {
  const { ana, bia, name } = await joinAndPickSides({ page, newContext, t, rt }, 'ghost');
  await ana.getByRole('button', { name: rt('tictaccrazy.lobby.game.ghost'), exact: true }).click();
  await ana.getByRole('button', { name: '3 × 3' }).click();
  await expect(bia.locator('.vm-summary')).toContainText(rt('tictaccrazy.lobby.game.ghost'));
  // Pushing options make no sense here: the push style is not offered.
  await expect(ana.getByRole('button', { name: rt('tictaccrazy.lobby.push.sliding') })).toHaveCount(
    0,
  );
  await hostStart(page, name, t);

  const yourTurn = rt('tictaccrazy.game.yourTurn');
  await expect
    .poll(
      async () =>
        (await ana.getByText(yourTurn).isVisible()) || (await bia.getByText(yourTurn).isVisible()),
    )
    .toBe(true);
  const opener = (await ana.getByText(yourTurn).isVisible()) ? ana : bia;
  const other = opener === ana ? bia : ana;
  for (const screen of [ana, bia]) {
    await expect(screen.locator('[data-cell]')).toHaveCount(9);
    await expect(screen.getByText(rt('tictaccrazy.game.keeps', { count: 4 }))).toBeVisible();
  }

  // The board keeps four marks per team: the opener places 0, 2, 7 and 5, the other player 4, 6, 3 and 8 (no line).
  const plays: [Page, number][] = [
    [opener, 0],
    [other, 4],
    [opener, 2],
    [other, 6],
    [opener, 7],
    [other, 3],
    [opener, 5],
    [other, 8],
  ];
  for (const [screen, cell] of plays) {
    await expect(screen.getByText(yourTurn)).toBeVisible();
    await screen.locator(`[data-cell="${String(cell)}"]`).click();
  }
  // The opener holds four marks: the oldest (cell 0) is translucent on both screens, before the next mark.
  await expect(opener.getByText(yourTurn)).toBeVisible();
  for (const screen of [ana, bia]) {
    await expect(screen.locator('[data-cell="0"]')).toHaveClass(/vm-vanishing/);
  }
  await opener.locator('[data-cell="1"]').click();
  for (const screen of [ana, bia]) {
    await expect(screen.locator('[data-cell="1"]')).toHaveText(/^[XO]$/);
    await expect(screen.locator('[data-cell="0"]')).toHaveText('');
    // Now the other team holds four marks too: its oldest (cell 4) is the one marked to vanish.
    await expect(screen.locator('.vm-vanishing')).toHaveCount(1);
    await expect(screen.locator('[data-cell="4"]')).toHaveClass(/vm-vanishing/);
  }
});

test('repeated entry: a team cannot push the same entry three times in a row', async ({
  page,
  newContext,
  t,
  rt,
}) => {
  const { ana, bia, name } = await joinAndPickSides({ page, newContext, t, rt }, 'repeat');
  await hostStart(page, name, t);
  const yourTurn = rt('tictaccrazy.game.yourTurn');
  await expect
    .poll(
      async () =>
        (await ana.getByText(yourTurn).isVisible()) || (await bia.getByText(yourTurn).isVisible()),
    )
    .toBe(true);
  const opener = (await ana.getByText(yourTurn).isVisible()) ? ana : bia;
  const other = opener === ana ? bia : ana;
  const edge = (side: string, number: number) => rt(`tictaccrazy.game.edge.${side}`, { number });
  const entry = (screen: Page, side: string, number: number) =>
    screen.getByRole('button', { name: edge(side, number) });

  // Each team pushes the same entry twice; the rival's move in between does not reset the count.
  await entry(opener, 'left', 1).click();
  await expect(other.getByText(yourTurn)).toBeVisible();
  await entry(other, 'right', 3).click();
  await expect(opener.getByText(yourTurn)).toBeVisible();
  await entry(opener, 'left', 1).click();
  await expect(other.getByText(yourTurn)).toBeVisible();
  await entry(other, 'right', 3).click();
  await expect(opener.getByText(yourTurn)).toBeVisible();

  // The opener's entry now reads as used twice and is disabled; any other entry still works.
  const blocked = opener.locator('[data-edge="left"][data-index="0"]');
  await expect(blocked).toBeDisabled();
  await expect(blocked).toHaveAttribute(
    'aria-label',
    new RegExp(rt('tictaccrazy.game.edge.blocked')),
  );
  await expect(entry(opener, 'left', 2)).toBeEnabled();
  await entry(opener, 'left', 2).click();

  // The other team has the same restriction on its own entry, and the opener's entry is free for it.
  await expect(other.getByText(yourTurn)).toBeVisible();
  await expect(other.locator('[data-edge="right"][data-index="2"]')).toBeDisabled();
  await expect(other.locator('[data-edge="left"][data-index="0"]')).toBeEnabled();
});

test('quick reactions: a reaction shows on the other screen with the name, then fades', async ({
  page,
  newContext,
  t,
  rt,
}) => {
  // Reactions belong to the match: the lobby has no bar.
  const { ana, bia } = await startMatch({ page, newContext, t, rt }, 'reaction');
  await ana.getByRole('button', { name: rt('tictaccrazy.reaction.fire') }).click();
  await expect(bia.locator('.vm-reaction-chip')).toHaveText('🔥 Ana');
  await expect(bia.locator('.vm-reaction-chip')).toBeHidden({ timeout: 6_000 });

  // The cooldown is per player: Bia can react right after Ana did.
  await bia.getByRole('button', { name: rt('tictaccrazy.reaction.wow') }).click();
  await expect(ana.locator('.vm-reaction-chip')).toHaveText('😮 Bia');
});

test('powers: the host picks the game, each team holds a public power and the mover uses it once', async ({
  page,
  newContext,
  t,
  rt,
}) => {
  const { ana, bia, name } = await joinAndPickSides({ page, newContext, t, rt }, 'powers');
  await ana.getByRole('button', { name: rt('tictaccrazy.lobby.game.powers'), exact: true }).click();
  await expect(bia.locator('.vm-summary')).toContainText(rt('tictaccrazy.lobby.game.powers'));
  await hostStart(page, name, t);

  const yourTurn = rt('tictaccrazy.game.yourTurn');
  const hasTurn = async (screen: Page) => await screen.getByText(yourTurn).isVisible();
  await expect.poll(async () => (await hasTurn(ana)) || (await hasTurn(bia))).toBe(true);
  const mover = (await hasTurn(ana)) ? ana : bia;
  const other = mover === ana ? bia : ana;
  const moverTeam = mover === ana ? 'X' : 'O';
  const edge = (side: string, number: number) => rt(`tictaccrazy.game.edge.${side}`, { number });

  // Both screens see the two powers, and they are different ones.
  for (const screen of [ana, bia]) await expect(screen.locator('.vm-power-chip')).toHaveCount(2);
  const chips = await ana.locator('.vm-power-chip').allTextContents();
  expect(new Set(chips.map((chip) => chip.split(':')[1])).size).toBe(2);
  await expect(other.locator('[data-power]')).toHaveCount(0);

  // One normal move each so there is an X and an O on the board, then the mover uses the power.
  await mover.getByRole('button', { name: edge('left', 1) }).click();
  await expect(other.getByText(yourTurn)).toBeVisible();
  await other.getByRole('button', { name: edge('right', 3) }).click();
  await expect(mover.getByText(yourTurn)).toBeVisible();
  const use = mover.locator('[data-power]');
  const kind = await use.getAttribute('data-power');
  await use.click();
  if (kind === 'double') {
    await mover.getByRole('button', { name: edge('left', 2) }).click();
    await mover.getByRole('button', { name: edge('top', 2) }).click();
  } else if (kind === 'swap') {
    // After the first mark only marks of the other team stay pickable.
    await mover.locator('.vm-pickable').first().click();
    await mover.locator('.vm-pickable').first().click();
  } else {
    await mover.locator('.vm-pickable').first().click();
  }

  // The power is spent on both screens, the turn passed, and the mover has no button left.
  for (const screen of [ana, bia]) {
    await expect(screen.locator(`.vm-power-chip[data-team="${moverTeam}"]`)).toHaveAttribute(
      'data-used',
      'true',
    );
  }
  await expect(other.getByText(yourTurn)).toBeVisible();
  await expect(mover.locator('[data-power]')).toHaveCount(0);
});

test('arena: six people, the losing team leaves for the queue and the first two waiting take its side', async ({
  page,
  newContext,
  t,
  rt,
}) => {
  const name = `Tic-Tac-Crazy E2E arena ${t.locale}`;
  const { code } = await openRoomAsAdmin(page, name, t, GAME_KEY);
  const joinUrl = `${WEB_URL}/?code=${code}`;
  const copy = { label: t('controller.join.nickname.label'), submit: t('controller.join.submit') };
  const join = rt('tictaccrazy.lobby.join');

  // Seat order is join order: Ana (the creator, so the game host) 0 ... Fabi 5.
  const ana = await page.context().newPage();
  await joinAs(ana, joinUrl, 'Ana', copy);
  const people: Record<string, Page> = { Ana: ana };
  for (const nickname of ['Bia', 'Caio', 'Duda', 'Eva', 'Fabi']) {
    people[nickname] = await (await newContext()).newPage();
    await joinAs(people[nickname], joinUrl, nickname, copy);
  }
  const screen = (nickname: string) => people[nickname] as Page;
  const team: Record<string, 'X' | 'O'> = { Ana: 'X', Bia: 'X', Caio: 'O', Duda: 'O' };
  for (const [nickname, side] of Object.entries(team)) {
    await screen(nickname)
      .getByRole('button', { name: join })
      .nth(side === 'X' ? 0 : 1)
      .click();
  }

  // The host picks the Arena: the two who took no side wait in the queue, and the lobby says so.
  await ana.getByRole('button', { name: rt('tictaccrazy.lobby.mode.arena'), exact: true }).click();
  await expect(screen('Eva').getByText(readyText(rt))).toBeVisible();
  await hostStart(page, name, t);

  const yourTurn = rt('tictaccrazy.game.yourTurn');
  const edge = (side: string, number: number) => rt(`tictaccrazy.game.edge.${side}`, { number });
  const turnOf = async () => {
    let found = '';
    await expect
      .poll(async () => {
        for (const nickname of Object.keys(team)) {
          if (await screen(nickname).getByText(yourTurn).isVisible()) found = nickname;
          if (found) return true;
        }
        return false;
      })
      .toBe(true);
    return found;
  };

  // Eva and Fabi follow the match from their phones and see the queue.
  await expect(screen('Eva').getByText(rt('tictaccrazy.game.watching'))).toBeVisible();
  await expect(
    screen('Eva').getByText(rt('tictaccrazy.arena.queue', { names: 'Eva, Fabi' })),
  ).toBeVisible();

  // The team that opens wins: it fills row 1 (left, right, left, right) while the rivals push elsewhere.
  const winner = team[await turnOf()] as 'X' | 'O';
  const loser = winner === 'X' ? 'O' : 'X';
  const losing: [string, number][] = [
    ['left', 4],
    ['right', 4],
    ['bottom', 2],
  ];
  let won = 0;
  let lost = 0;
  while (won < 4) {
    const mover = await turnOf();
    if (team[mover] === winner) {
      await screen(mover)
        .getByRole('button', { name: edge(won % 2 ? 'right' : 'left', 1) })
        .click();
      won += 1;
    } else {
      const [side, number] = losing[lost] as [string, number];
      await screen(mover)
        .getByRole('button', { name: edge(side, number) })
        .click();
      lost += 1;
    }
    // The turn passes before the next probe, so the previous mover is not read again.
    if (won < 4) await expect(screen(mover).getByText(yourTurn)).toBeHidden();
  }

  // Result: the winning pair has one win each, and the host starts the next match.
  await expect(
    screen('Eva').getByText(rt('tictaccrazy.game.matchWin', { team: winner })),
  ).toBeVisible();
  await expect(screen('Eva').locator('.vm-arena-row')).toHaveCount(2);
  await ana.getByRole('button', { name: rt('tictaccrazy.host.nextMatch') }).click();

  // The losing pair is out and waits; Eva and Fabi took its side.
  const leaving = Object.keys(team).filter((nickname) => team[nickname] === loser);
  const staying = Object.keys(team).filter((nickname) => team[nickname] === winner);
  for (const nickname of leaving) {
    await expect(screen(nickname).getByText(rt('tictaccrazy.game.watching'))).toBeVisible();
  }
  // The match screen lists each team's people in its own panel.
  const inPanel = (nickname: string, side: string) =>
    screen(nickname).locator(`.vm-team-panel-${side} .vm-roster li`, { hasText: nickname });
  for (const nickname of ['Eva', 'Fabi']) {
    await expect(inPanel(nickname, loser)).toBeVisible();
  }
  for (const nickname of staying) {
    await expect(inPanel(nickname, winner)).toBeVisible();
  }
});

test('arena on a big screen: the creator watches, phones join by code, the display shows teams, queue and the first move', async ({
  page,
  newContext,
  t,
  rt,
}) => {
  const key = 'vuoo.tictacarena';
  const name = `Tic-Tac-Crazy Arena E2E ${t.locale}`;
  const { code } = await openRoomAsAdmin(page, name, t, key);
  const joinUrl = `${WEB_URL}/?code=${code}`;
  const copy = { label: t('controller.join.nickname.label'), submit: t('controller.join.submit') };
  const join = rt('tictaccrazy.lobby.join');

  // "Open" shows the creator's screen: the big screen, with the join QR Code of the room.
  const display = await page.context().newPage();
  await display.goto(`/experiences/${key}`);
  await display
    .getByRole('listitem')
    .filter({ hasText: name })
    .getByRole('link', { name: t('admin.experience.rooms.openOwn') })
    .click();
  const screen = display.getByTestId('tictacarena-display');
  await expect(screen).toBeVisible();
  expect(await readQrCode(display.getByTestId('tictacarena-join').locator('svg'))).toMatch(
    new RegExp(`/\\?code=${code}$`),
  );

  // Six phones join; four pick sides and two wait: the big screen shows both teams and the queue.
  const people: Record<string, Page> = {};
  for (const nickname of ['Ana', 'Bia', 'Caio', 'Duda', 'Eva', 'Fabi']) {
    people[nickname] = await (await newContext()).newPage();
    await joinAs(people[nickname], joinUrl, nickname, copy);
  }
  const team: Record<string, 'X' | 'O'> = { Ana: 'X', Bia: 'X', Caio: 'O', Duda: 'O' };
  for (const [nickname, side] of Object.entries(team)) {
    await (people[nickname] as Page)
      .getByRole('button', { name: join })
      .nth(side === 'X' ? 0 : 1)
      .click();
  }
  await expect(screen.locator('.tcd-team-X .tcd-player-name')).toHaveText(['Ana', 'Bia']);
  await expect(screen.locator('.tcd-team-O .tcd-player-name')).toHaveText(['Caio', 'Duda']);
  await expect(
    screen.getByText(rt('tictaccrazy.arena.queue', { names: 'Eva, Fabi' })),
  ).toBeVisible();
  await expect(screen.getByText(readyText(rt))).toBeVisible();

  // The creator starts the match from the room settings; the board appears on the big screen with the first turn.
  await openSettings(page, name, t, key);
  await page
    .getByTestId('room-settings')
    .getByRole('button', { name: t('tictacarena.host.start'), exact: true })
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: t('tictacarena.host.start'), exact: true })
    .last()
    .click();
  await expect(screen.locator('.tcd-cell')).toHaveCount(16);
  await expect(screen.locator('.tcd-turn-active')).toHaveCount(1);

  // The player of the turn pushes in from the left of row 1 and the mark shows on the big screen.
  const yourTurn = rt('tictaccrazy.game.yourTurn');
  let mover = '';
  await expect
    .poll(async () => {
      for (const nickname of Object.keys(team)) {
        if (await (people[nickname] as Page).getByText(yourTurn).isVisible()) mover = nickname;
      }
      return mover;
    })
    .not.toBe('');
  await (people[mover] as Page)
    .getByRole('button', { name: rt('tictaccrazy.game.edge.left', { number: 1 }) })
    .click();
  await expect(screen.locator('.tcd-cell-X, .tcd-cell-O')).toHaveCount(1);
});
