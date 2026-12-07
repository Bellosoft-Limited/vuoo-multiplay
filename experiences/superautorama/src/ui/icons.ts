// Pictograms of the power-ups (GDD §13), shared by the phone and the big screen. They are symbols, not text: the
// name shown or read next to each one goes through the catalogs.
import type { PowerUp } from '../contracts.js';

export const POWER_UP_ICONS: Readonly<Record<PowerUp, string>> = {
  shield: '🛡️',
  banana: '🍌',
  boost: '⚡',
};

/** The Display's sound button: speaker on, speaker off. Its label goes through the catalogs. */
export const SOUND_ICONS = { on: '🔊', off: '🔇' } as const;
