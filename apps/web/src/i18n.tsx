import {
  createPlatformTranslator,
  formatDateTime,
  SUPPORTED_LOCALES,
  type Locale,
  type NamespaceKey,
  type Translator,
} from '@vuoo/i18n';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ChangeEvent,
  type ReactNode,
} from 'react';

import { initialUiLocale, localeName, storeUiLocale } from './ui-locale.js';

// Localization of the Admin (ADR-0011). The UI locale is the operator's own: the stored choice, else the browser
// languages, else en-GB. It never reaches the server; the room locale is a separate field of the room.

const ADMIN_NAMESPACES = ['common', 'admin', 'ui'] as const;

export type AdminKey = NamespaceKey<(typeof ADMIN_NAMESPACES)[number]>;
export type AdminTranslator = Translator<AdminKey>;

export const createAdminTranslator = (locale: Locale): AdminTranslator =>
  createPlatformTranslator(locale, ADMIN_NAMESPACES);

interface UiLocaleValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: AdminTranslator;
}

const UiLocaleContext = createContext<UiLocaleValue | null>(null);

export function UiLocaleProvider({
  initial,
  children,
}: {
  /** Fixed starting locale (tests); by default it comes from storage and the browser. */
  initial?: Locale;
  children: ReactNode;
}) {
  const [locale, setCurrent] = useState<Locale>(() => initial ?? initialUiLocale());
  const t = useMemo(() => createAdminTranslator(locale), [locale]);

  const setLocale = useCallback((next: Locale) => {
    setCurrent(next);
    storeUiLocale(next);
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const value = useMemo(() => ({ locale, setLocale, t }), [locale, setLocale, t]);
  return <UiLocaleContext.Provider value={value}>{children}</UiLocaleContext.Provider>;
}

export function useUiLocale(): UiLocaleValue {
  const context = useContext(UiLocaleContext);
  if (!context) throw new Error('useUiLocale outside UiLocaleProvider');
  return context;
}

/** Translator of the current UI locale. */
export const useT = (): AdminTranslator => useUiLocale().t;

/** Short date and time of an ISO instant, in the UI locale. */
export function useFormatDate(): (iso: string) => string {
  const { locale } = useUiLocale();
  return useCallback(
    (iso: string) =>
      formatDateTime(locale, new Date(iso), { dateStyle: 'short', timeStyle: 'short' }),
    [locale],
  );
}

/** Language switch for the header and the login screen; the choice is kept in this browser. */
export function LocaleSwitch() {
  const { locale, setLocale, t } = useUiLocale();
  return (
    <select
      aria-label={t('admin.locale.label')}
      className="h-8 rounded-md border border-input bg-background px-2 text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      value={locale}
      onChange={(event: ChangeEvent<HTMLSelectElement>) => {
        const next = SUPPORTED_LOCALES.find((option) => option === event.target.value);
        if (next) setLocale(next);
      }}
    >
      {SUPPORTED_LOCALES.map((option) => (
        <option key={option} value={option} lang={option}>
          {localeName(option)}
        </option>
      ))}
    </select>
  );
}
