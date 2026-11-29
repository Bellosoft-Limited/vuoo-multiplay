// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PairingForm } from './pairing-form.js';
import type { pairDisplay } from './pairing-api.js';

// Typing the pairing code on the big screen.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CREDENTIAL = 'c'.repeat(43);

describe('PairingForm', () => {
  let container: HTMLElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  const input = () => container.querySelector<HTMLInputElement>('#pairing-code');
  const button = () => container.querySelector<HTMLButtonElement>('button[type="submit"]');

  function type(value: string) {
    const field = input();
    if (!field) throw new Error('no field');
    // React tracks the value through the native setter.
    const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    act(() => {
      descriptor?.set?.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  const submit = () =>
    act(async () => {
      button()?.form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });

  function render(pair: typeof pairDisplay, onPaired = vi.fn<(credential: string) => void>()) {
    act(() => {
      root.render(<PairingForm onPaired={onPaired} pair={pair} />);
    });
    return onPaired;
  }

  it('enables the button only with the 6 characters of the code', () => {
    render(vi.fn());
    expect(button()?.disabled).toBe(true);
    type('abc23');
    expect(button()?.disabled).toBe(true);
    type('abc234');
    expect(button()?.disabled).toBe(false);
  });

  it('shows the code in capitals, sends it normalized and hands the credential over', async () => {
    const pair = vi
      .fn<typeof pairDisplay>()
      .mockResolvedValue({ ok: true, credential: CREDENTIAL });
    const onPaired = render(pair);

    type('abc 234');
    expect(input()?.value).toBe('ABC 234');
    await submit();

    expect(pair).toHaveBeenCalledWith('ABC234');
    expect(onPaired).toHaveBeenCalledWith(CREDENTIAL);
    // The credential is not written anywhere on the page.
    expect(container.innerHTML).not.toContain(CREDENTIAL);
  });

  it.each([
    ['PAIRING_CODE_INVALID', 'That code is not valid'],
    ['PAIRING_CODE_EXPIRED', 'expired or was already used'],
    ['RATE_LIMITED', 'Too many wrong codes'],
    ['NETWORK_ERROR', 'No connection to the server'],
    ['INTERNAL_ERROR', 'Could not connect this screen'],
  ] as const)('on %s it says why, as an alert, and keeps the form', async (failure, text) => {
    const pair = vi.fn<typeof pairDisplay>().mockResolvedValue({ ok: false, failure });
    const onPaired = render(pair);

    type('ABC234');
    await submit();

    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain(text);
    expect(onPaired).not.toHaveBeenCalled();
    expect(input()?.value).toBe('ABC234');

    // Typing again clears the message.
    type('ABC235');
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('does not send twice while the exchange is in progress', async () => {
    let finish: (value: Awaited<ReturnType<typeof pairDisplay>>) => void = () => undefined;
    const pair = vi.fn<typeof pairDisplay>(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    render(pair);

    type('ABC234');
    await submit();
    await submit();
    expect(pair).toHaveBeenCalledTimes(1);
    expect(button()?.disabled).toBe(true);

    await act(async () => {
      finish({ ok: false, failure: 'PAIRING_CODE_INVALID' });
      await Promise.resolve();
    });
    expect(button()?.disabled).toBe(false);
  });
});
