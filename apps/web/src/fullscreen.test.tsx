// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { enterFullscreen, FullscreenToggle } from './fullscreen.js';

// The game screens enter full screen from a tap and offer a corner button to leave or re-enter it.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
let current: Element | null;

beforeEach(() => {
  current = null;
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => current });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  Reflect.deleteProperty(document.documentElement, 'requestFullscreen');
  Reflect.deleteProperty(document, 'exitFullscreen');
});

function supportFullscreen() {
  const request = vi.fn(() => {
    current = document.documentElement;
    document.dispatchEvent(new Event('fullscreenchange'));
    return Promise.resolve();
  });
  const exit = vi.fn(() => {
    current = null;
    document.dispatchEvent(new Event('fullscreenchange'));
    return Promise.resolve();
  });
  Object.defineProperty(document.documentElement, 'requestFullscreen', {
    configurable: true,
    value: request,
  });
  Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exit });
  return { request, exit };
}

const render = () => {
  act(() => {
    root.render(<FullscreenToggle enterLabel="enter" exitLabel="exit" />);
  });
  return container.querySelector<HTMLButtonElement>('[data-testid="fullscreen-toggle"]');
};

describe('full screen', () => {
  it('shows no button where the browser has no Fullscreen API', () => {
    Object.defineProperty(document.documentElement, 'requestFullscreen', {
      configurable: true,
      value: undefined,
    });
    expect(render()).toBeNull();
  });

  it('the button leaves full screen and enters it again', () => {
    const { request, exit } = supportFullscreen();
    act(() => {
      enterFullscreen();
    });
    const button = render();
    expect(request).toHaveBeenCalledTimes(1);
    expect(button?.getAttribute('aria-label')).toBe('exit');

    act(() => {
      button?.click();
    });
    expect(exit).toHaveBeenCalledTimes(1);
    expect(button?.getAttribute('aria-label')).toBe('enter');

    act(() => {
      button?.click();
    });
    expect(request).toHaveBeenCalledTimes(2);
    expect(button?.getAttribute('aria-label')).toBe('exit');
  });
});
