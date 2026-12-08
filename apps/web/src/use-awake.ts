import { useEffect, useState } from 'react';

// The creator's big screen keeps its own corner buttons (back, Game controls; ADR-0019) out of the game's way, like a
// video player's controls: they show in full when the screen opens and while the creator moves the pointer, touches
// the screen or presses a key, then fade a few seconds after the last input.

/** How long the corner buttons stay in full after the creator's last input. */
export const AWAKE_MS = 4000;

const WAKE_EVENTS = ['pointermove', 'pointerdown', 'keydown'] as const;

/** True when the page opens and for `ms` after each pointer move, touch or key press anywhere on it. */
export function useAwake(ms = AWAKE_MS): boolean {
  const [awake, setAwake] = useState(true);

  useEffect(() => {
    const sleep = () => {
      setAwake(false);
    };
    let timer = window.setTimeout(sleep, ms);
    const wake = () => {
      setAwake(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(sleep, ms);
    };
    for (const type of WAKE_EVENTS) window.addEventListener(type, wake, { passive: true });
    return () => {
      window.clearTimeout(timer);
      for (const type of WAKE_EVENTS) window.removeEventListener(type, wake);
    };
  }, [ms]);

  return awake;
}
