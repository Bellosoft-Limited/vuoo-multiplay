// Start level in the room form (GDD §9; a configuration editor, ADR-0021): a list of the levels the room has, the ten
// built-in ones and then the creator's own from the levels editor, under their names. It follows the levels as they
// are added and removed; when the chosen level goes, the room starts on level 1 again. The server checks the start
// level against the room's levels (`firewaterConfigurationSchema`).
import type { ConfigEditorContext, ConfigEditorValues } from '@vuoo/experience-sdk/client';

import { BUILT_IN_LEVEL_COUNT, CUSTOM_LEVELS, START_LEVELS } from '../contracts.js';

const CSS = `
.fw-start-level { box-sizing: border-box; width: 100%; height: 2.5rem; padding: 0 0.75rem; border-radius: 0.375rem;
  border: 1px solid rgba(127,127,127,0.45); background: transparent; color: inherit; font: inherit;
  font-size: 0.875rem; }
.fw-start-level option { color: initial; }
`;

/** The creator's levels in the form as it is now: each one's name, `null` while it has none. */
function customLevelNames(values: ConfigEditorValues): (string | null)[] {
  const levels = values.customLevels;
  if (!Array.isArray(levels)) return [];
  return (levels as unknown[]).slice(0, CUSTOM_LEVELS.max).map((level) => {
    const name: unknown =
      typeof level === 'object' && level !== null ? (level as { name?: unknown }).name : undefined;
    return typeof name === 'string' && name.trim() !== '' ? name.trim() : null;
  });
}

export interface StartLevelOption {
  readonly value: string;
  readonly label: string;
}

/**
 * One option per level of the room: "Level 2: Hold On" for a built-in level, "Level 11: <its name>" for one of the
 * creator's, as in Play level's list (GDD §10), and "Level 11" for one without a name yet.
 */
export function startLevelOptions(
  t: ConfigEditorContext['t'],
  values: ConfigEditorValues,
): StartLevelOption[] {
  const names = customLevelNames(values);
  return START_LEVELS.slice(0, BUILT_IN_LEVEL_COUNT + names.length).map((value, index) => {
    const name = names[index - BUILT_IN_LEVEL_COUNT] ?? null;
    return {
      value,
      label:
        name === null
          ? t(`firewater.config.startLevel.option.${value}`)
          : t('firewater.level.title', { number: index + 1, name }),
    };
  });
}

export function mountStartLevelEditor(
  element: HTMLElement,
  context: ConfigEditorContext,
): () => void {
  const doc = element.ownerDocument;
  const style = doc.createElement('style');
  style.textContent = CSS;
  const select = doc.createElement('select');
  select.className = 'fw-start-level';
  select.dataset.testid = 'firewater-start-level';
  select.setAttribute('aria-label', context.t('firewater.config.startLevel.title'));

  function render(): void {
    const options = startLevelOptions(context.t, context.getValues());
    const value = typeof context.value === 'string' ? context.value : START_LEVELS[0];
    const chosen = options.some((option) => option.value === value) ? value : START_LEVELS[0];
    select.replaceChildren(
      ...options.map((option) => {
        const node = doc.createElement('option');
        node.value = option.value;
        node.textContent = option.label;
        return node;
      }),
    );
    select.value = chosen;
    if (chosen !== context.value) context.onChange(chosen);
  }

  const onSelect = () => {
    context.onChange(select.value);
  };
  select.addEventListener('change', onSelect);
  const unsubscribe = context.subscribe(render);
  render();
  element.append(style, select);
  return () => {
    unsubscribe();
    select.removeEventListener('change', onSelect);
    style.remove();
    select.remove();
  };
}
