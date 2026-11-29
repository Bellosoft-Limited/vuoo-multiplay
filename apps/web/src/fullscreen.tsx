import { useEffect, useState } from 'react';

// Full screen for the game screens (the player's phone and the creator's big screen). Browsers only allow entering
// full screen from a user gesture, so the player enters it with the "Join" tap and a corner button leaves or
// re-enters it. Where the Fullscreen API does not exist (Safari on iPhone) the button is not shown.

/** The standard methods may be missing at run time (old WebKit), whatever the DOM types say. */
interface WebkitDocument {
  exitFullscreen?: () => Promise<void>;
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}
interface WebkitElement {
  requestFullscreen?: (options?: FullscreenOptions) => Promise<void>;
  webkitRequestFullscreen?: () => Promise<void> | void;
}

function fullscreenElement(): Element | null {
  return document.fullscreenElement ?? (document as WebkitDocument).webkitFullscreenElement ?? null;
}

export function fullscreenSupported(): boolean {
  if (typeof document === 'undefined') return false;
  const root = document.documentElement as WebkitElement;
  return (
    typeof root.requestFullscreen === 'function' ||
    typeof root.webkitRequestFullscreen === 'function'
  );
}

/** A phone or tablet: the join tap enters full screen there, not on a computer. */
export function isTouchDevice(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
}

/** Enters full screen; call it inside a user gesture. Failures (denied, unsupported) are ignored. */
export function enterFullscreen(): void {
  if (!fullscreenSupported() || fullscreenElement()) return;
  const root = document.documentElement as WebkitElement;
  try {
    const request = root.requestFullscreen
      ? root.requestFullscreen({ navigationUI: 'hide' })
      : root.webkitRequestFullscreen?.();
    void Promise.resolve(request).catch(() => undefined);
  } catch {
    // Not allowed here: the page stays as it is.
  }
}

export function exitFullscreen(): void {
  if (!fullscreenElement()) return;
  const doc = document as WebkitDocument;
  try {
    const exit = doc.exitFullscreen ? doc.exitFullscreen() : doc.webkitExitFullscreen?.();
    void Promise.resolve(exit).catch(() => undefined);
  } catch {
    // Already left.
  }
}

function useIsFullscreen(): boolean {
  const [active, setActive] = useState(
    () => typeof document !== 'undefined' && fullscreenElement() !== null,
  );
  useEffect(() => {
    const update = () => {
      setActive(fullscreenElement() !== null);
    };
    document.addEventListener('fullscreenchange', update);
    document.addEventListener('webkitfullscreenchange', update);
    return () => {
      document.removeEventListener('fullscreenchange', update);
      document.removeEventListener('webkitfullscreenchange', update);
    };
  }, []);
  return active;
}

/** Small corner button: leaves full screen, or enters it again. */
export function FullscreenToggle({
  enterLabel,
  exitLabel,
}: {
  enterLabel: string;
  exitLabel: string;
}) {
  const active = useIsFullscreen();
  if (!fullscreenSupported()) return null;
  return (
    <button
      type="button"
      aria-label={active ? exitLabel : enterLabel}
      title={active ? exitLabel : enterLabel}
      data-testid="fullscreen-toggle"
      onClick={active ? exitFullscreen : enterFullscreen}
      className="fixed top-2 right-2 z-50 grid size-9 place-items-center rounded-full bg-black/40 text-white opacity-50 hover:opacity-100 focus-visible:opacity-100"
    >
      <svg
        viewBox="0 0 24 24"
        className="size-5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        aria-hidden="true"
      >
        {active ? (
          <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />
        ) : (
          <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
        )}
      </svg>
    </button>
  );
}
