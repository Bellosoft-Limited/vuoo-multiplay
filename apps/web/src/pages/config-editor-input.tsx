import type { Locale } from '@vuoo/contracts';
import { mountConfigEditor, type ConfigEditorRegistry } from '@vuoo/experience-sdk/client';
import { Button } from '@vuoo/ui';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import {
  parsedConfigValues,
  parseJsonText,
  type ConfigField,
  type ConfigValues,
} from '../config-form.js';
import type { AdminTranslator } from '../i18n.js';

export interface ConfigEditorInputProps {
  registry: ConfigEditorRegistry;
  experienceKey: string;
  /** The field and the editor its schema names (`x-vuoo-editor`). */
  field: ConfigField;
  editor: string;
  /** Every field of the form and their current texts, for `getValues` and `subscribe`. */
  fields: readonly ConfigField[];
  values: ConfigValues;
  /** UI locale of the creator. */
  locale: Locale;
  t: AdminTranslator;
  /** Stores the field's text: the JSON of the editor's value, or the string or number it gives; empty for `undefined`. */
  onChange: (text: string) => void;
  /** The generic input, shown when editing the raw JSON or when the editor is unavailable. */
  children: ReactNode;
}

const textOf = (value: string | boolean | undefined): string =>
  typeof value === 'string' ? value : '';

/** The text the form keeps for a value an editor gives to a field it does not show as JSON. */
const plainText = (value: unknown): string =>
  typeof value === 'string'
    ? value
    : typeof value === 'number' && Number.isFinite(value)
      ? String(value)
      : '';

/**
 * A configuration field filled by the experience's editor (docs/experience-sdk.md §11.1, ADR-0017, ADR-0021). The form
 * keeps the field as text; the editor sees it parsed, JSON for a JSON field and as the form parses the others. For a
 * JSON field a toggle switches to the raw JSON and back. If the editor cannot be loaded or mounted, the generic input
 * stays. The editor only helps to fill the field: the server validates it.
 */
export function ConfigEditorInput({
  registry,
  experienceKey,
  field,
  editor,
  fields,
  values,
  locale,
  t,
  onChange,
  children,
}: ConfigEditorInputProps) {
  const host = useRef<HTMLDivElement>(null);
  const [rawJson, setRawJson] = useState(false);
  const [failed, setFailed] = useState(false);
  const showEditor = !rawJson && !failed;
  const name = field.name;
  const json = field.kind === 'json';

  // The editor's context reads the form as it is now, not as it was when the editor was mounted.
  const latest = useRef({ field, fields, values, t, onChange });
  useLayoutEffect(() => {
    latest.current = { field, fields, values, t, onChange };
  });

  const listeners = useRef(new Set<() => void>());
  const others = useMemo(
    () => JSON.stringify(Object.entries(values).filter(([key]) => key !== name)),
    [values, name],
  );
  const notified = useRef(others);
  useEffect(() => {
    if (notified.current === others) return;
    notified.current = others;
    for (const listener of [...listeners.current]) {
      try {
        listener();
      } catch {
        setFailed(true);
      }
    }
  }, [others]);

  useEffect(() => {
    const element = host.current;
    if (!showEditor || !element) return;
    const editorListeners = listeners.current;
    return mountConfigEditor(
      element,
      registry,
      experienceKey,
      editor,
      {
        locale,
        field: name,
        get value() {
          const current = latest.current;
          if (current.field.kind === 'json') return parseJsonText(textOf(current.values[name]));
          return parsedConfigValues([current.field], current.values, current.t)[name];
        },
        onChange(value) {
          const current = latest.current;
          if (current.field.kind !== 'json') {
            current.onChange(plainText(value));
            return;
          }
          // `undefined` (or a value JSON cannot represent, such as a function) empties the field.
          const text = JSON.stringify(value) as string | undefined;
          current.onChange(text ?? '');
        },
        getValues() {
          const current = latest.current;
          const rest = current.fields.filter((candidate) => candidate.name !== name);
          return parsedConfigValues(rest, current.values, current.t);
        },
        subscribe(listener) {
          editorListeners.add(listener);
          return () => {
            editorListeners.delete(listener);
          };
        },
      },
      {
        onError: () => {
          setFailed(true);
        },
      },
    );
  }, [showEditor, registry, experienceKey, editor, name, locale]);

  if (failed) {
    return (
      <>
        {children}
        <p className="text-sm text-muted-foreground">
          {t('admin.createRoom.config.editorUnavailable')}
        </p>
      </>
    );
  }

  return (
    <>
      {showEditor ? (
        <div
          ref={host}
          role="group"
          aria-label={field.label}
          data-testid={`config-editor-${name}`}
        />
      ) : (
        children
      )}
      {json && (
        <Button
          variant="outline"
          size="sm"
          className="justify-self-start"
          onClick={() => {
            setRawJson((current) => !current);
          }}
        >
          {rawJson ? t('admin.createRoom.config.useEditor') : t('admin.createRoom.config.editJson')}
        </Button>
      )}
    </>
  );
}
