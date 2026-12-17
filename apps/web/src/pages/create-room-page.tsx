import {
  createRoomRequestSchema,
  SUPPORTED_LOCALES,
  type ExperienceSummary,
  type CreateRoomRequest,
  type Locale,
} from '@vuoo/contracts';

type RoomVisibility = CreateRoomRequest['visibility'];
import {
  Alert,
  AlertDescription,
  Button,
  buttonVariants,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
} from '@vuoo/ui';
import { useEffect, useMemo, useState, type SyntheticEvent, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';

import { createTranslator } from '@vuoo/i18n';

import { describeApiError } from '../api.js';
import { useAuth } from '../auth.js';
import {
  buildConfig,
  configFieldsFrom,
  initialConfigValues,
  localizeConfigFields,
  type ConfigField,
  type ConfigValues,
} from '../config-form.js';
import {
  describeExperience,
  loadExperienceCatalogs,
  type ExperienceCatalogUi,
} from '../experience-catalogs.js';
import { experienceConfigEditors } from '../experiences.js';
import { useT, useUiLocale, type AdminTranslator } from '../i18n.js';
import { localeName } from '../ui-locale.js';
import { ConfigEditorInput, type ConfigEditorInputProps } from './config-editor-input.js';

/** Participant limit applied by the contract when the field is empty. */
const DEFAULT_MAX_PARTICIPANTS = createRoomRequestSchema.parse({
  name: 'x',
  experienceKey: 'vuoo.x',
}).maxParticipants;

export function CreateRoomPage() {
  const { api, handleError } = useAuth();
  const { locale: uiLocale } = useUiLocale();
  const t = useT();
  const navigate = useNavigate();
  // Coming from an experience page (?experience=), that experience is already chosen.
  const [searchParams] = useSearchParams();
  const requestedExperience = searchParams.get('experience') ?? '';
  const [experiences, setExperiences] = useState<ExperienceSummary[] | null>(null);
  const [name, setName] = useState('');
  const [experienceKey, setExperienceKey] = useState('');
  // Created from an experience page, a room is meant to be found there: public. From "My rooms", the contract
  // default (private, ADR-0006): a closed event must not show up in the list by accident.
  const [visibility, setVisibility] = useState<RoomVisibility>(
    requestedExperience ? 'public' : 'private',
  );
  // Room locale (ADR-0011): defaults to the UI locale of this browser and is fixed once the room exists.
  const [locale, setLocale] = useState<Locale>(uiLocale);
  const [maxParticipants, setMaxParticipants] = useState(String(DEFAULT_MAX_PARTICIPANTS));
  const [configValues, setConfigValues] = useState<ConfigValues>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.listExperiences().then(
      (list) => {
        setExperiences(list);
        const [first] = list;
        if (list.some((candidate) => candidate.key === requestedExperience)) {
          setExperienceKey(requestedExperience);
        } else if (list.length === 1 && first) setExperienceKey(first.key);
      },
      (caught: unknown) => {
        handleError(caught);
        setError(describeApiError(caught, t));
      },
    );
  }, [api, handleError, t, requestedExperience]);

  const experience = experiences?.find((e) => e.key === experienceKey);
  // A game for an exact number of players has no limit to choose: the room takes that number.
  const fixedPlayers =
    experience && experience.players.min === experience.players.max ? experience.players.max : null;
  const configFields = useMemo(
    () => (experience ? configFieldsFrom(experience.configurationSchema) : []),
    [experience],
  );

  useEffect(() => {
    setConfigValues(initialConfigValues(configFields));
  }, [configFields]);

  // The title, the description and the labels of the settings are keys of the experience catalogs (ADR-0006,
  // ADR-0018): they are shown once the catalogs are loaded, in the interface language. Without catalogs (none
  // registered, or the download failed) the title is the proper noun, there is no description and the labels show as
  // the schema gives them.
  const [catalogUis, setCatalogUis] = useState<Record<string, ExperienceCatalogUi> | null>(null);
  useEffect(() => {
    if (!experiences) return;
    let active = true;
    void loadExperienceCatalogs(experiences.map((item) => item.key)).then((loaded) => {
      if (active) setCatalogUis(loaded);
    });
    return () => {
      active = false;
    };
  }, [experiences]);
  const catalogsReady = catalogUis !== null;
  const describe = (item: ExperienceSummary) =>
    describeExperience(item, catalogUis?.[item.key], uiLocale);
  const shownFields = useMemo(() => {
    const catalogs = catalogUis?.[experienceKey]?.catalogs;
    // Only the experience's own catalogs: a label cannot name a platform message.
    const translate = catalogs ? createTranslator(uiLocale, catalogs) : null;
    return localizeConfigFields(configFields, (text) =>
      translate?.has(text) ? translate(text) : text,
    );
  }, [configFields, catalogUis, experienceKey, uiLocale]);
  const experienceDescription = experience ? describe(experience).description : '';

  // The room can only use a locale its experience supports: keep the UI default when possible, else the first one.
  useEffect(() => {
    const supported = experience?.locales;
    const [first] = supported ?? [];
    if (supported && first && !supported.includes(locale)) setLocale(first);
  }, [experience, locale]);

  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    const errors: Record<string, string> = {};
    const config = buildConfig(configFields, configValues, t);
    if (!config.ok) {
      for (const [field, message] of Object.entries(config.errors)) {
        errors[`config.${field}`] = message;
      }
    }
    const input = createRoomRequestSchema.safeParse({
      name,
      experienceKey,
      experienceConfig: config.ok ? config.config : {},
      locale,
      visibility,
      maxParticipants:
        fixedPlayers ?? (maxParticipants.trim() === '' ? undefined : Number(maxParticipants)),
    });
    if (!input.success) {
      for (const issue of input.error.issues) {
        const [field] = issue.path;
        if (field === 'name') errors.name = t('admin.createRoom.error.name');
        if (field === 'experienceKey')
          errors.experienceKey = t('admin.createRoom.error.experience');
        if (field === 'locale') errors.locale = t('admin.createRoom.error.locale');
        if (field === 'maxParticipants') {
          errors.maxParticipants = t('admin.createRoom.error.maxParticipants', {
            max: DEFAULT_MAX_PARTICIPANTS,
          });
        }
      }
    }
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0 || !input.success) return;

    // One click (ADR-0004, ADR-0008): the room opens, its game starts, and the creator lands on their screen.
    setBusy(true);
    setError(null);
    try {
      const room = await api.createRoom(input.data);
      await api.runRoomAction(room.id, 'open');
      void navigate(`/rooms/${room.id}/screen`);
    } catch (caught) {
      handleError(caught);
      setError(describeApiError(caught, t));
      setBusy(false);
    }
  }

  return (
    <Card className="mx-auto max-w-xl">
      <CardHeader>
        <CardTitle>{t('admin.createRoom.title')}</CardTitle>
        <CardDescription>{t('admin.createRoom.description')}</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="grid gap-5" onSubmit={(event) => void submit(event)} noValidate>
          <Field id="room-name" label={t('admin.createRoom.name.label')} error={fieldErrors.name}>
            <Input
              id="room-name"
              value={name}
              maxLength={100}
              required
              aria-invalid={fieldErrors.name ? true : undefined}
              onChange={(event) => {
                setName(event.target.value);
              }}
            />
          </Field>

          <Field
            id="room-experience"
            label={t('admin.createRoom.experience.label')}
            error={fieldErrors.experienceKey}
          >
            <select
              id="room-experience"
              className="h-10 rounded-md border border-input bg-background px-3 text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              value={experienceKey}
              required
              disabled={experiences === null}
              aria-invalid={fieldErrors.experienceKey ? true : undefined}
              onChange={(event) => {
                setExperienceKey(event.target.value);
              }}
            >
              <option value="">
                {experiences === null ? t('common.status.loading') : t('admin.createRoom.choose')}
              </option>
              {experiences?.map((e) => (
                <option key={e.key} value={e.key}>
                  {describe(e).title}
                </option>
              ))}
            </select>
            {experienceDescription && (
              <p className="text-sm text-muted-foreground">{experienceDescription}</p>
            )}
          </Field>

          <Field
            id="room-locale"
            label={t('admin.createRoom.locale.label')}
            error={fieldErrors.locale}
          >
            <select
              id="room-locale"
              className="h-10 rounded-md border border-input bg-background px-3 text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              value={locale}
              onChange={(event) => {
                setLocale(event.target.value as Locale);
              }}
            >
              {(experience?.locales ?? SUPPORTED_LOCALES).map((option) => (
                <option key={option} value={option}>
                  {localeName(option)}
                </option>
              ))}
            </select>
            <p className="text-sm text-muted-foreground">{t('admin.createRoom.locale.hint')}</p>
          </Field>

          <Field
            id="room-visibility"
            label={t('admin.createRoom.visibility.label')}
            error={undefined}
          >
            <select
              id="room-visibility"
              className="h-10 rounded-md border border-input bg-background px-3 text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              value={visibility}
              onChange={(event) => {
                setVisibility(event.target.value === 'private' ? 'private' : 'public');
              }}
            >
              <option value="public">{t('admin.createRoom.visibility.public')}</option>
              <option value="private">{t('admin.createRoom.visibility.private')}</option>
            </select>
            <p className="text-sm text-muted-foreground">
              {visibility === 'public'
                ? t('admin.createRoom.visibility.publicHint')
                : t('admin.createRoom.visibility.privateHint')}
            </p>
          </Field>

          {fixedPlayers === null && (
            <Field
              id="room-max-participants"
              label={t('admin.createRoom.maxParticipants.label')}
              error={fieldErrors.maxParticipants}
            >
              <Input
                id="room-max-participants"
                type="number"
                inputMode="numeric"
                min={1}
                max={DEFAULT_MAX_PARTICIPANTS}
                value={maxParticipants}
                aria-invalid={fieldErrors.maxParticipants ? true : undefined}
                onChange={(event) => {
                  setMaxParticipants(event.target.value);
                }}
              />
            </Field>
          )}

          {configFields.length > 0 && (
            <fieldset className="grid gap-4 rounded-lg border border-border p-4">
              <legend className="px-1 text-sm font-medium">
                {t('admin.createRoom.config.legend')}
              </legend>
              {!catalogsReady && (
                <p className="text-sm text-muted-foreground">{t('common.status.loading')}</p>
              )}
              {catalogsReady &&
                shownFields.map((field) => (
                  <ConfigInput
                    key={`${experienceKey}:${field.name}`}
                    field={field}
                    value={configValues[field.name]}
                    error={fieldErrors[`config.${field.name}`]}
                    t={t}
                    editor={
                      field.editor && Object.hasOwn(experienceConfigEditors, experienceKey)
                        ? {
                            registry: experienceConfigEditors,
                            experienceKey,
                            editor: field.editor,
                            fields: configFields,
                            values: configValues,
                            locale: uiLocale,
                          }
                        : undefined
                    }
                    onChange={(value) => {
                      setConfigValues((current) => ({ ...current, [field.name]: value }));
                    }}
                  />
                ))}
            </fieldset>
          )}

          {error && (
            <Alert variant="destructive" role="alert">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Link
              to={requestedExperience ? `/experiences/${requestedExperience}` : '/'}
              className={buttonVariants({ variant: 'outline' })}
            >
              {t('admin.createRoom.cancel')}
            </Link>
            <Button type="submit" disabled={busy || experiences === null}>
              {busy ? t('admin.createRoom.submitting') : t('admin.createRoom.submit')}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function Field({
  id,
  label,
  error,
  children,
}: {
  id: string;
  label: string;
  error: string | undefined;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error && (
        <p id={`${id}-error`} className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

/** What a field with an experience editor (ADR-0017, ADR-0021) needs besides its own value. */
type ConfigEditorTarget = Pick<
  ConfigEditorInputProps,
  'registry' | 'experienceKey' | 'editor' | 'fields' | 'values' | 'locale'
>;

function ConfigInput({
  field,
  value,
  error,
  t,
  editor,
  onChange,
}: {
  t: AdminTranslator;
  field: ConfigField;
  value: string | boolean | undefined;
  error: string | undefined;
  /** Set when the experience supplies an editor for this field. */
  editor: ConfigEditorTarget | undefined;
  onChange: (value: string | boolean) => void;
}) {
  const id = `config-${field.name}`;
  // An option list with a default always holds one of its options (the default to start with): nothing to leave out.
  const alwaysSet = field.kind === 'enum' && field.defaultValue !== undefined;
  const label =
    field.required || alwaysSet
      ? field.label
      : t('admin.createRoom.config.optional', { label: field.label });
  const invalid = error ? true : undefined;

  if (field.kind === 'boolean') {
    return (
      <div className="grid gap-1">
        <label htmlFor={id} className="flex items-center gap-2 text-sm font-medium">
          <input
            id={id}
            type="checkbox"
            className="size-4"
            checked={value === true}
            onChange={(event) => {
              onChange(event.target.checked);
            }}
          />
          {field.label}
        </label>
        {field.description && <p className="text-sm text-muted-foreground">{field.description}</p>}
      </div>
    );
  }

  const text = typeof value === 'string' ? value : '';
  const json = (
    <textarea
      id={id}
      className="min-h-20 rounded-md border border-input bg-background px-3 py-2 font-mono text-sm"
      value={text}
      aria-invalid={invalid}
      onChange={(event) => {
        onChange(event.target.value);
      }}
    />
  );
  const generic =
    field.kind === 'enum' ? (
      <select
        id={id}
        className="h-10 rounded-md border border-input bg-background px-3 text-sm"
        value={text}
        aria-invalid={invalid}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      >
        {!alwaysSet && <option value="">{t('admin.createRoom.choose')}</option>}
        {field.options?.map((option) => (
          <option key={option} value={option}>
            {field.optionLabels?.[option] ?? option}
          </option>
        ))}
      </select>
    ) : field.kind === 'json' ? (
      json
    ) : (
      <Input
        id={id}
        type={field.kind === 'string' ? 'text' : 'number'}
        inputMode={field.kind === 'integer' ? 'numeric' : undefined}
        step={field.kind === 'integer' ? 1 : 'any'}
        value={text}
        aria-invalid={invalid}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    );
  return (
    <Field id={id} label={label} error={error}>
      {editor ? (
        <ConfigEditorInput {...editor} field={field} t={t} onChange={onChange}>
          {generic}
        </ConfigEditorInput>
      ) : (
        generic
      )}
      {field.description && <p className="text-sm text-muted-foreground">{field.description}</p>}
    </Field>
  );
}
