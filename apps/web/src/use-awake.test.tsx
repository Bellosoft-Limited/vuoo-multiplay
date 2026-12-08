// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AWAKE_MS, useAwake } from './use-awake.js';

// The big screen's corner buttons show in full when the screen opens and while the creator uses it, then fade.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

function Probe() {
  return <p>{useAwake() ? 'awake' : 'asleep'}</p>;
}

beforeEach(() => {
  vi.useFakeTimers();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root.render(<Probe />);
  });
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.useRealTimers();
});

const state = () => container.textContent;
const wait = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};
const input = (type: string) => {
  act(() => {
    window.dispatchEvent(new Event(type));
  });
};

describe('useAwake', () => {
  it('is awake when the screen opens and falls asleep after a while without input', () => {
    expect(state()).toBe('awake');
    wait(AWAKE_MS - 1);
    expect(state()).toBe('awake');
    wait(1);
    expect(state()).toBe('asleep');
  });

  it('wakes on a pointer move, a touch or a key, and each input starts the wait again', () => {
    wait(AWAKE_MS);
    for (const type of ['pointermove', 'pointerdown', 'keydown']) {
      input(type);
      expect(state(), type).toBe('awake');
      wait(AWAKE_MS);
      expect(state(), type).toBe('asleep');
    }
    input('pointermove');
    wait(AWAKE_MS - 1000);
    input('pointermove');
    wait(AWAKE_MS - 1000);
    expect(state()).toBe('awake');
  });
});
