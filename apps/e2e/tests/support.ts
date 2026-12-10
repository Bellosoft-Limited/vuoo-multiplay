import {
  expect,
  test as base,
  type BrowserContext,
  type BrowserContextOptions,
  type Locator,
  type Page,
  type WebSocketRoute,
} from '@playwright/test';
import {
  SUPPORTED_LOCALES,
  createTranslator,
  isLocale,
  platformCatalog,
  NAMESPACES,
  type Locale,
  type Translator,
} from '@vuoo/i18n';
import { catalogs as stacklesCatalogs } from '@vuoo/stackles/locales';
import { catalogs as typeshotCatalogs } from '@vuoo/typeshot/locales';
import { catalogs as tictacarenaCatalogs } from '@vuoo/tictaccrazy/arena-locales';
import { catalogs as tictaccrazyCatalogs } from '@vuoo/tictaccrazy/locales';
import jsQR from 'jsqr';
import fs from 'node:fs';
import path from 'node:path';

export { E2E_ADMIN } from './credentials.js';
import { E2E_ADMIN } from './credentials.js';

/** Locales every flow runs in: one Playwright project per entry (see playwright.config.ts). */
export const E2E_LOCALES: readonly Locale[] = SUPPORTED_LOCALES;

/**
 * Locale of every room in the suite. The only game, TypeShot, has a word repertoire only in pt-BR, so its rooms are
 * pt-BR whatever the project; the web app around them (menu, settings) follows the project locale (ADR-0011).
 */
export const ROOM_LOCALE: Locale = 'pt-BR';

/** Translator over every platform namespace plus the game catalogs; expected texts are read from the catalogs. */
export function createE2eTranslator(locale: Locale): Translator {
  const catalogFor = (target: Locale) => ({
    ...platformCatalog(target, NAMESPACES),
    ...typeshotCatalogs[target],
    ...stacklesCatalogs[target],
    ...tictaccrazyCatalogs[target],
    ...tictacarenaCatalogs[target],
  });
  return createTranslator<string>(locale, {
    'en-GB': catalogFor('en-GB'),
    'pt-BR': catalogFor('pt-BR'),
  });
}

/**
 * Regular expression for a message whose listed parameters are not known in advance (a roll delta, a status
 * word, a date): the text around them must match, the parameters match anything.
 */
export function messagePattern(
  t: Translator,
  key: string,
  params: Record<string, string | number> = {},
  wildcards: readonly string[] = [],
): RegExp {
  const marker = (name: string) => `<<${name}>>`;
  const filled = {
    ...params,
    ...Object.fromEntries(wildcards.map((name) => [name, marker(name)])),
  };
  const escaped = t(key, filled).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(escaped.replace(/<<\w+>>/g, '.+'));
}

/** Matches any of the given messages (for results that depend on the server's draw). */
export function anyPattern(...patterns: RegExp[]): RegExp {
  return new RegExp(patterns.map((pattern) => `(?:${pattern.source})`).join('|'));
}

interface LocaleFixtures {
  /** The locale of the current Playwright project: browser language and the texts of the web app. */
  roomLocale: Locale;
  /** Texts of the web app (menu, sign-in, settings, join form before the room is known), in the project locale. */
  t: Translator;
  /** Texts of the room screens (big screen, phone once in the room), in the room locale (ROOM_LOCALE). */
  rt: Translator;
  /** Like `browser.newContext`, but in the locale of the project and closed when the test ends. */
  newContext: (options?: BrowserContextOptions) => Promise<BrowserContext>;
}

/**
 * `test` with the locale fixtures. Each project of the configuration sets Playwright's `locale`, which gives the
 * pages their `navigator.languages`; `browser.newContext()` does not inherit it, hence `newContext`.
 */
export const test = base.extend<LocaleFixtures>({
  roomLocale: async ({ locale }, use) => {
    if (!isLocale(locale)) throw new Error(`Project locale ${String(locale)} is not supported`);
    await use(locale);
  },
  t: async ({ roomLocale }, use) => {
    await use(createE2eTranslator(roomLocale));
  },
  // Playwright reads the fixture's dependencies from the destructuring pattern: this one has none.
  // eslint-disable-next-line no-empty-pattern
  rt: async ({}, use) => {
    await use(createE2eTranslator(ROOM_LOCALE));
  },
  newContext: async ({ browser, roomLocale }, use) => {
    const contexts: BrowserContext[] = [];
    await use(async (options) => {
      const context = await browser.newContext({ ...options, locale: roomLocale });
      contexts.push(context);
      return context;
    });
    for (const context of contexts) await context.close();
  },
});

/**
 * Reads the QR Code as a phone would: rasterises the SVG at the size it appears on screen and
 * decodes the pixels with jsQR. Returns the text or `null` if it is not legible.
 */
export async function readQrCode(svg: Locator, scale = 1): Promise<string | null> {
  const image = await svg.evaluate(async (element, factor) => {
    const box = element.getBoundingClientRect();
    const width = Math.round(box.width * factor);
    const height = Math.round(box.height * factor);
    const markup = new XMLSerializer().serializeToString(element);
    const url = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml' }));
    try {
      const img = new Image(width, height);
      img.src = url;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('canvas 2d unavailable');
      context.drawImage(img, 0, 0, width, height);
      return { width, height, data: Array.from(context.getImageData(0, 0, width, height).data) };
    } finally {
      URL.revokeObjectURL(url);
    }
  }, scale);
  const result = jsQR(Uint8ClampedArray.from(image.data), image.width, image.height);
  return result?.data ?? null;
}

/**
 * Gives the test control over the page realtime drops: drops the socket and refuses new connections
 * until `allow()`. It must be installed before the page opens the socket.
 */
export async function controlRealtime(page: Page) {
  const state = { blocked: false, open: [] as WebSocketRoute[] };
  await page.routeWebSocket('**/realtime', (route) => {
    if (state.blocked) {
      void route.close();
      return;
    }
    route.connectToServer();
    state.open.push(route);
  });
  return {
    async drop() {
      state.blocked = true;
      for (const route of state.open.splice(0)) await route.close();
    },
    allow() {
      state.blocked = false;
    },
  };
}

/**
 * The server limits sign-in to 5 attempts per minute per IP (ADR-0005). Every project of the run signs in from the
 * same IP, and Playwright starts a new worker for each project, so the attempts and the session cookies are kept in
 * a file (inside `test-results`, which Playwright clears at the start of a run) shared by the workers of a run.
 */
const LOGIN_WINDOW_MS = 60_000;
// One below the server limit (5), so a clock difference between this process and the server never trips it.
const LOGIN_LIMIT = 4;
const SESSION_FILE = path.join(import.meta.dirname, '..', 'test-results', 'admin-session.json');

type Cookies = Awaited<ReturnType<BrowserContext['cookies']>>;
interface AdminSessionState {
  attempts: number[];
  cookies: Cookies;
}

function readSessionState(): AdminSessionState {
  try {
    return JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8')) as AdminSessionState;
  } catch {
    return { attempts: [], cookies: [] };
  }
}

function writeSessionState(state: AdminSessionState): void {
  fs.mkdirSync(path.dirname(SESSION_FILE), { recursive: true });
  fs.writeFileSync(SESSION_FILE, JSON.stringify(state));
}

/** Waits until a sign-in attempt is allowed, then records it. */
export async function beforeLoginAttempt(): Promise<void> {
  const state = readSessionState();
  const now = Date.now();
  state.attempts = state.attempts.filter((at) => now - at < LOGIN_WINDOW_MS);
  const blockedBy = state.attempts[state.attempts.length - LOGIN_LIMIT];
  if (blockedBy !== undefined) {
    const waitMs = blockedBy + LOGIN_WINDOW_MS - now + 1_000;
    test.setTimeout(test.info().timeout + waitMs);
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }
  state.attempts.push(Date.now());
  writeSessionState(state);
}

/** Fills and submits the sign-in form with the `local` operator account (ADR-0005); the page must be on `/login`. */
export async function submitLocalSignIn(page: Page, t: Translator, password = E2E_ADMIN.password) {
  // The sign-in page is a lazy chunk: wait for the form before looking at the provider switch.
  await expect(page.getByLabel(t('admin.login.email'))).toBeVisible();
  const useLocal = page.getByRole('button', { name: t('admin.login.useLocal') });
  if (await useLocal.isVisible()) await useLocal.click();
  await page.getByLabel(t('admin.login.email')).fill(E2E_ADMIN.email);
  await page.getByLabel(t('admin.login.password')).fill(password);
  await beforeLoginAttempt();
  await page.getByRole('button', { name: t('admin.login.submit') }).click();
}

/** Operator session cookies, reused between tests (the session does not depend on the language). Ends on the menu. */
export async function signInAsAdmin(page: Page, t: Translator) {
  const { cookies } = readSessionState();
  if (cookies.length > 0) {
    await page.context().addCookies(cookies);
    await page.goto('/');
    const signedIn = await expect(page.getByRole('heading', { name: t('admin.experiences.title') }))
      .toBeVisible({ timeout: 3_000 })
      .then(
        () => true,
        () => false,
      );
    if (signedIn) return;
  }
  await page.goto('/login');
  await submitLocalSignIn(page, t);
  // Sign-in returns to the page that asked for it; the helper always ends on the menu.
  await expect(page).not.toHaveURL(/\/login$/);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: t('admin.experiences.title') })).toBeVisible();
  writeSessionState({ ...readSessionState(), cookies: await page.context().cookies() });
}

/** Origin of the Display app in the E2E stack (playwright.config.ts). */
export const DISPLAY_URL = 'http://localhost:5274';

/** Origin of the web app, which is also the join URL of the QR Codes (ADR-0009). */
export const WEB_URL = 'http://localhost:5273';

/** The experience of the suite's rooms unless a flow names another (the helpers take an optional key). */
export const GAME = 'vuoo.typeshot';

/**
 * Signs in and creates a room of `experience` (TypeShot by default; it opens at once and the creator lands on their
 * screen, ADR-0008), then goes back to the experience page and opens the room settings (⚙). Returns the public
 * code.
 */
export async function openRoomAsAdmin(
  page: Page,
  name: string,
  t: Translator,
  experience: string = GAME,
  /** Fills the game's own settings in the creation form, after the room fields. */
  configure?: (page: Page) => Promise<void>,
) {
  await signInAsAdmin(page, t);
  await page.goto(`/rooms/new?experience=${experience}`);
  await page.getByLabel(t('admin.createRoom.name.label')).fill(name);
  // A game for an exact number of players asks for no limit: its rooms take that number.
  await expect(page.getByLabel(t('admin.createRoom.experience.label'))).toHaveValue(experience);
  const limit = page.getByLabel(t('admin.createRoom.maxParticipants.label'));
  if (await limit.isVisible()) await limit.fill('20');
  await page.getByLabel(t('admin.createRoom.locale.label')).selectOption(ROOM_LOCALE);
  // The game's settings load after the form, then its editors, each filling its field as it mounts.
  const settings = page.getByRole('group', { name: t('admin.createRoom.config.legend') });
  await expect(settings.getByText(t('common.status.loading'))).toHaveCount(0);
  for (const editor of await settings.locator('[data-testid^="config-editor-"]').all()) {
    await expect(editor.locator(':scope > *').first()).toBeAttached();
  }
  await configure?.(page);
  await page.getByRole('button', { name: t('admin.createRoom.submit') }).click();
  await expect(page.getByTestId('creator-screen')).toBeVisible();
  await openSettings(page, name, t, experience);
  const code = (await page.getByTestId('room-public-code').innerText()).replace(/\s/g, '');
  return { code };
}

/** Opens the settings (⚙) of one of the user's rooms from the page of `experience` (TypeShot by default). */
export async function openSettings(
  page: Page,
  name: string,
  t: Translator,
  experience: string = GAME,
) {
  await page.goto(`/experiences/${experience}`);
  await page.getByRole('button', { name: t('admin.settings.open', { room: name }) }).click();
  await expect(page.getByTestId('room-settings')).toBeVisible();
  await expect(page.getByTestId('room-public-code')).toBeVisible();
}

/** Closes the room from its settings: it ends and disappears from the lists (ADR-0008). */
export async function closeRoom(page: Page, t: Translator) {
  const settings = page.getByTestId('room-settings');
  await settings
    .getByRole('button', { name: t('admin.room.action.close.label'), exact: true })
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: t('admin.room.action.close.confirmLabel') })
    .last()
    .click();
  await expect(settings).toBeHidden();
}

/**
 * Asks for a pairing code in the host panel and returns it, without the spacing of the display. When a code is
 * already shown, waits for the new one to replace it.
 */
export async function requestPairingCode(admin: Page, t: Translator): Promise<string> {
  const shown = admin.getByTestId('pairing-code');
  const previous = (await shown.count()) > 0 ? await shown.innerText() : undefined;
  await admin
    .getByRole('button', {
      name: new RegExp(
        `^(${t('admin.room.pairing.generate')}|${t('admin.room.pairing.another')})$`,
      ),
    })
    .click();
  await expect(shown).toBeVisible();
  if (previous !== undefined) await expect(shown).not.toHaveText(previous);
  return (await shown.innerText()).replace(/\s/g, '');
}

/** Types a pairing code on the Display, as the person at the big screen does. */
export async function enterPairingCode(display: Page, code: string, t: Translator) {
  await display.getByLabel(t('display.pairing.label')).fill(code);
  await display.getByRole('button', { name: t('display.pairing.submit') }).click();
}

/** Pairs the big screen the way two people do: the host asks for a code, someone types it on the Display. */
export async function pairDisplay(admin: Page, display: Page, t: Translator) {
  const code = await requestPairingCode(admin, t);
  await display.goto(DISPLAY_URL);
  await enterPairingCode(display, code, t);
  return code;
}
