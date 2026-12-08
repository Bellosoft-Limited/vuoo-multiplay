import type { ExperienceClient } from '@vuoo/experience-sdk/client';
import { createTranslator } from '@vuoo/i18n';
import { useEffect, useState } from 'react';

import { ApiError } from './api.js';
import { loadExperienceCatalogs, type ExperienceCatalogUi } from './experience-catalogs.js';
import { useUiLocale } from './i18n.js';

// The game's host actions (ADR-0008, ADR-0019): commands the game declares with the `host` role and an empty payload.
// The platform offers them in the room settings and on the creator's big screen, and sends them the same way from
// both.

/**
 * Sends `command` on a host client like any host command (deduplication, limits). Resolves when the game accepts it;
 * otherwise throws an `ApiError` with the game's refusal code, or `NETWORK_ERROR` when it never reached the game.
 */
export async function runHostAction(client: ExperienceClient, command: string): Promise<void> {
  const session = client.createUiSession();
  const result = session ? await session.context.sendCommand(command, {}) : null;
  session?.close();
  if (result?.ok) return;
  // The game's refusal says what went wrong; only a command that never reached it is a network problem.
  if (!result || result.code === 'NOT_CONNECTED' || result.code === 'CONNECTION_LOST') {
    throw new ApiError(0, 'NETWORK_ERROR');
  }
  throw new ApiError(0, result.code);
}

/**
 * The text of a key of the game's catalogs (host action labels) in the interface language; the key itself until the
 * catalogs load. Loads nothing while `enabled` is false.
 */
export function useGameLabel(experienceKey: string, enabled = true): (key: string) => string {
  const { locale } = useUiLocale();
  const [gameText, setGameText] = useState<ExperienceCatalogUi | undefined>();

  useEffect(() => {
    if (!enabled) return undefined;
    let active = true;
    void loadExperienceCatalogs([experienceKey]).then((loaded) => {
      if (active) setGameText(loaded[experienceKey]);
    });
    return () => {
      active = false;
    };
  }, [experienceKey, enabled]);

  const gameT = gameText ? createTranslator(locale, gameText.catalogs) : undefined;
  return (key) => (gameT?.has(key) ? gameT(key) : key);
}
