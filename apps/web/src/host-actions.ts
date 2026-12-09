import type { RoomHostAction } from '@vuoo/contracts';
import type { ExperienceClient } from '@vuoo/experience-sdk/client';
import { createTranslator } from '@vuoo/i18n';
import { useEffect, useState } from 'react';

import { ApiError } from './api.js';
import { useAuth } from './auth.js';
import { loadExperienceCatalogs, type ExperienceCatalogUi } from './experience-catalogs.js';
import { useUiLocale } from './i18n.js';

// The game's host actions (ADR-0008, ADR-0019, ADR-0020): commands the game declares with the `host` role. The
// platform offers them in the room settings and on the creator's big screen, and sends them the same way from both:
// with an empty payload, or with the option chosen in the action's list as `{ choice }`.

/**
 * Sends `command` on a host client like any host command (deduplication, limits), with the chosen option of its list
 * when it has one. Resolves when the game accepts it; otherwise throws an `ApiError` with the game's refusal code, or
 * `NETWORK_ERROR` when it never reached the game.
 */
export async function runHostAction(
  client: ExperienceClient,
  command: string,
  choice?: string,
): Promise<void> {
  const session = client.createUiSession();
  const payload = choice === undefined ? {} : { choice };
  const result = session ? await session.context.sendCommand(command, payload) : null;
  session?.close();
  if (result?.ok) return;
  // The game's refusal says what went wrong; only a command that never reached it is a network problem.
  if (!result || result.code === 'NOT_CONNECTED' || result.code === 'CONNECTION_LOST') {
    throw new ApiError(0, 'NETWORK_ERROR');
  }
  throw new ApiError(0, result.code);
}

/**
 * The room's host actions (ADR-0020), from the server, which gives a list's options from the room's configuration;
 * `[]` until they load, when `enabled` is false, or when they cannot be loaded.
 */
export function useRoomHostActions(roomId: string, enabled = true): readonly RoomHostAction[] {
  const { api, handleError } = useAuth();
  const [actions, setActions] = useState<readonly RoomHostAction[]>([]);

  useEffect(() => {
    if (!enabled) return undefined;
    let active = true;
    api.getHostActions(roomId).then(
      (loaded) => {
        if (active) setActions(loaded);
      },
      (caught: unknown) => {
        handleError(caught);
      },
    );
    return () => {
      active = false;
    };
  }, [api, roomId, enabled, handleError]);

  return enabled ? actions : [];
}

/** A key of the game's catalogs in the interface language, with its parameters. */
export type GameLabel = (key: string, params?: Record<string, string | number>) => string;

/**
 * The text of a key of the game's catalogs (host action labels and options) in the interface language; the key itself
 * until the catalogs load. Loads nothing while `enabled` is false.
 */
export function useGameLabel(experienceKey: string, enabled = true): GameLabel {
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
  return (key, params) => (gameT?.has(key) ? gameT(key, params) : key);
}
