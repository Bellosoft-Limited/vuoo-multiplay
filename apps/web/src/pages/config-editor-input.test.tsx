// @vitest-environment happy-dom
import type {
  ConfigEditorContext,
  ConfigEditorRegistry,
  MountConfigEditor,
} from '@vuoo/experience-sdk/client';
import { act, StrictMode, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { configFieldsFrom, type ConfigValues } from '../config-form.js';
import { createAdminTranslator } from '../i18n.js';
import { ConfigEditorInput } from './config-editor-input.js';

// A configuration field filled by the experience's editor (docs/experience-sdk.md §11.1, ADR-0017).

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fields = configFieldsFrom({
  properties: {
    laps: { type: 'integer', minimum: 1 },
    track: { type: 'object', 'x-vuoo-editor': 'track' },
  },
});
const [, trackField] = fields;
const t = createAdminTranslator('en-GB');
const catalogs = {
  'en-GB': { 'probe.editor.title': 'Draw the track' },
  'pt-BR': { 'probe.editor.title': 'Desenhe a pista' },
};

let container: HTMLDivElement;
let root: Root;
let current: ConfigValues;
let setValues: (values: ConfigValues) => void;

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

function Harness({ registry, initial }: { registry: ConfigEditorRegistry; initial: ConfigValues }) {
  const [values, update] = useState(initial);
  current = values;
  setValues = update;
  if (!trackField) throw new Error('fixture');
  return (
    <ConfigEditorInput
      registry={registry}
      experienceKey="vuoo.probe"
      field={trackField}
      editor="track"
      fields={fields}
      values={values}
      locale="pt-BR"
      t={t}
      onChange={(text) => {
        update((previous) => ({ ...previous, track: text }));
      }}
    >
      <textarea data-testid="json" readOnly value={String(values.track)} />
    </ConfigEditorInput>
  );
}

/** An editor that records its context and draws one element. */
function probeEditor() {
  const contexts: ConfigEditorContext[] = [];
  const unmount = vi.fn();
  const track = vi.fn<MountConfigEditor>((element, context) => {
    contexts.push(context);
    const canvas = document.createElement('p');
    canvas.textContent = context.t('probe.editor.title');
    element.append(canvas);
    return () => {
      canvas.remove();
      unmount();
    };
  });
  const registry: ConfigEditorRegistry = {
    'vuoo.probe': () => Promise.resolve({ editors: { track }, catalogs }),
  };
  return { registry, track, contexts, unmount };
}

async function render(
  registry: ConfigEditorRegistry,
  initial: ConfigValues = { laps: '3', track: '{"points":[1]}' },
  strict = false,
) {
  await act(async () => {
    const harness = <Harness registry={registry} initial={initial} />;
    root.render(strict ? <StrictMode>{harness}</StrictMode> : harness);
    await Promise.resolve();
  });
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
}

const button = (name: string) =>
  [...container.querySelectorAll('button')].find((b) => b.textContent === name);

describe('ConfigEditorInput', () => {
  it('mounts the editor with the parsed value, the UI locale and the game catalogs', async () => {
    const { registry, track, contexts } = probeEditor();
    await render(registry);
    expect(track).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Desenhe a pista');
    expect(container.querySelector('[data-testid="json"]')).toBeNull();
    const [context] = contexts;
    expect(context?.locale).toBe('pt-BR');
    expect(context?.field).toBe('track');
    expect(context?.value).toEqual({ points: [1] });
  });

  it('stores the JSON of the value the editor sets; undefined empties the field', async () => {
    const { registry, contexts } = probeEditor();
    await render(registry);
    act(() => {
      contexts[0]?.onChange({ points: [2, 3] });
    });
    expect(current.track).toBe('{"points":[2,3]}');
    expect(contexts[0]?.value).toEqual({ points: [2, 3] });
    act(() => {
      contexts[0]?.onChange(undefined);
    });
    expect(current.track).toBe('');
    expect(contexts[0]?.value).toBeUndefined();
  });

  it('gives the other fields parsed and notifies when one of them changes', async () => {
    const { registry, contexts } = probeEditor();
    await render(registry);
    const context = contexts[0];
    expect(context?.getValues()).toEqual({ laps: 3 });
    const listener = vi.fn();
    act(() => {
      context?.subscribe(listener);
    });
    act(() => {
      context?.onChange({ points: [] });
    });
    expect(listener).not.toHaveBeenCalled();
    act(() => {
      setValues({ ...current, laps: '5' });
    });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(context?.getValues()).toEqual({ laps: 5 });
    act(() => {
      setValues({ ...current, laps: 'x' });
    });
    expect(context?.getValues()).toEqual({});
  });

  it('switches to the raw JSON and back, remounting the editor', async () => {
    const { registry, track, unmount } = probeEditor();
    await render(registry);
    act(() => {
      button('Edit as JSON')?.click();
    });
    expect(unmount).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-testid="json"]')).not.toBeNull();
    await act(async () => {
      button('Use the editor')?.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(track).toHaveBeenCalledTimes(2);
    expect(container.querySelector('[data-testid="json"]')).toBeNull();
  });

  it('falls back to the JSON input when the editor cannot be loaded', async () => {
    for (const registry of [
      { 'vuoo.probe': () => Promise.reject(new Error('chunk')) },
      { 'vuoo.probe': () => Promise.resolve({ editors: {} }) },
    ] satisfies ConfigEditorRegistry[]) {
      await render(registry);
      expect(container.querySelector('[data-testid="json"]')).not.toBeNull();
      expect(container.textContent).toContain('The editor could not be loaded.');
      expect(button('Use the editor')).toBeUndefined();
      act(() => {
        root.unmount();
      });
      root = createRoot(container);
    }
  });

  it('under StrictMode mounts one editor and unmounts it with the form', async () => {
    const { registry, track, unmount } = probeEditor();
    await render(registry, undefined, true);
    expect(track).toHaveBeenCalledTimes(1);
    expect(container.querySelectorAll('p')).toHaveLength(1);
    act(() => {
      root.unmount();
    });
    expect(unmount).toHaveBeenCalledTimes(1);
    root = createRoot(container);
  });
});
