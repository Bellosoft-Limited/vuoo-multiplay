// @vitest-environment happy-dom
import type { ConfigEditorContext, ConfigEditorValues } from '@vuoo/experience-sdk/client';
import { createTestTranslator } from '@vuoo/experience-sdk/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { catalogs } from '../catalogs.js';
import { editors } from './editors.js';
import { blankLevel } from './level-editor-model.js';
import { mountStartLevelEditor } from './start-level-editor.js';

const t = createTestTranslator('en-GB', catalogs);

function harness(value: unknown, initial: ConfigEditorValues = {}) {
  let values = initial;
  let current = value;
  const listeners = new Set<() => void>();
  const changes: unknown[] = [];
  const context: ConfigEditorContext = {
    locale: 'en-GB',
    t,
    field: 'startLevel',
    get value() {
      return current;
    },
    onChange: (next) => {
      changes.push(next);
      current = next;
    },
    getValues: () => values,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return {
    context,
    changes,
    listeners,
    setValues(next: ConfigEditorValues) {
      values = next;
      listeners.forEach((listener) => {
        listener();
      });
    },
  };
}

const select = () => {
  const node = document.querySelector<HTMLSelectElement>('[data-testid="firewater-start-level"]');
  if (!node) throw new Error('no select');
  return node;
};
const labels = () => [...select().options].map((option) => option.textContent);

const levels = (...names: string[]) =>
  names.map((name, index) => blankLevel(`custom-${String(index + 1)}`, name));

afterEach(() => {
  document.body.replaceChildren();
});

describe('Start level in the room form', () => {
  it('is the editor the configuration names for startLevel', () => {
    expect(editors.startLevel).toBe(mountStartLevelEditor);
  });

  it('lists the ten built-in levels while the room has none of its own', () => {
    const h = harness('1');
    mountStartLevelEditor(document.body, h.context);
    expect(labels()).toHaveLength(10);
    expect(labels()[0]).toBe(t('firewater.config.startLevel.option.1'));
    expect(labels()[9]).toBe(t('firewater.config.startLevel.option.10'));
    expect(select().value).toBe('1');
    expect(select().getAttribute('aria-label')).toBe(t('firewater.config.startLevel.title'));
    expect(h.changes).toEqual([]);
  });

  it("adds one option per level of the room's own, by its name, as they are added", () => {
    const h = harness('1', { customLevels: levels('Lava Leap') });
    mountStartLevelEditor(document.body, h.context);
    expect(labels()).toHaveLength(11);
    expect(labels()[10]).toBe(t('firewater.level.title', { number: 11, name: 'Lava Leap' }));
    h.setValues({ customLevels: [...levels('Lava Leap', 'Twin Peaks'), { name: '  ' }] });
    expect(labels().slice(10)).toEqual([
      t('firewater.level.title', { number: 11, name: 'Lava Leap' }),
      t('firewater.level.title', { number: 12, name: 'Twin Peaks' }),
      t('firewater.config.startLevel.option.13'),
    ]);
  });

  it('sets the field to the level chosen', () => {
    const h = harness('1', { customLevels: levels('Lava Leap') });
    mountStartLevelEditor(document.body, h.context);
    select().value = '11';
    select().dispatchEvent(new Event('change'));
    expect(h.changes).toEqual(['11']);
  });

  it('starts on level 1 again when the level chosen is removed, or when the field is empty', () => {
    const h = harness('12', { customLevels: levels('Lava Leap', 'Twin Peaks') });
    mountStartLevelEditor(document.body, h.context);
    expect(select().value).toBe('12');
    h.setValues({ customLevels: levels('Lava Leap') });
    expect(h.changes).toEqual(['1']);
    expect(select().value).toBe('1');
    const empty = harness(undefined);
    document.body.replaceChildren();
    mountStartLevelEditor(document.body, empty.context);
    expect(empty.changes).toEqual(['1']);
  });

  it('removes what it drew and stops listening on unmount', () => {
    const h = harness('1');
    const unmount = mountStartLevelEditor(document.body, h.context);
    expect(h.listeners.size).toBe(1);
    unmount();
    expect(document.body.children).toHaveLength(0);
    expect(h.listeners.size).toBe(0);
  });
});
