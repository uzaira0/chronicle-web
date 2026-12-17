import { createContext, type PropsWithChildren, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import {
  getBaseLanguageCode,
  isRtlLanguage,
  LanguageCodes,
  PSEUDO_LOCALE,
  resolveLanguageCode,
  supportedLocale,
} from './language-codes';
import { createTranslator, type Translator } from './translator';

// Upstream persisted the participant's choice in a cookie read by i18next's language
// detector; the modern shell keeps the same intent with one localStorage key.
const STORAGE_KEY = 'chronicle.language';

export type LanguageContextValue = Translator & {
  /** The resolved translation-table code currently rendering (e.g. "es", "he-female"). */
  effectiveCode: string;
  /** Switch language by tag; gender only matters for gendered tables (Hebrew). */
  setLanguage: (languageTag: string, gender?: string | null) => void;
};

function selection(locale: Intl.Locale, gender?: string | null) {
  const tag = locale.toString();
  const effectiveCode = tag === PSEUDO_LOCALE ? tag : resolveLanguageCode(locale.language, gender);
  return { tag, effectiveCode };
}

const english = new Intl.Locale(LanguageCodes.ENGLISH);
let current = selection(english);

/** The language the provider is rendering, for code that runs outside React (class components). */
export function getCurrentLanguage(): string {
  return current.effectiveCode;
}

/** HTTP uses the selected BCP 47 tag, even when a region shares a translation table. */
export function getCurrentLanguageTag(): string {
  return current.tag;
}

function readStoredLanguage(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function storeLanguage(choice: string): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, choice);
  } catch {
    // Storage may be unavailable (private mode, blocked site data); the choice still applies in-page.
  }
}

/**
 * Resolve the initial language: an explicit `?lang=` (+ `?gender=`) on a participant link wins,
 * then a stored choice, then the browser language, then English — the same precedence upstream's
 * i18next detector applied.
 */
export function resolveInitialLanguage(search: string, stored: string | null, navigatorLanguage: string) {
  const params = new URLSearchParams(search);
  const requested = supportedLocale(params.get('lang'));
  if (requested) return selection(requested, params.get('gender'));
  if (stored === LanguageCodes.HEBREW_FEMALE || stored === LanguageCodes.HEBREW_MALE) {
    return { tag: getBaseLanguageCode(stored), effectiveCode: stored };
  }
  return selection(supportedLocale(stored) ?? supportedLocale(navigatorLanguage) ?? english);
}

function buildValue(effectiveCode: string, setLanguage: LanguageContextValue['setLanguage']): LanguageContextValue {
  return { ...createTranslator(effectiveCode), effectiveCode, setLanguage };
}

const ENGLISH_ONLY: LanguageContextValue = buildValue(LanguageCodes.ENGLISH, () => {});

const LanguageContext = createContext<LanguageContextValue>(ENGLISH_ONLY);

type LanguageProviderProps = PropsWithChildren<{
  /** Query string used to seed the language (defaults to the page URL). */
  initialSearch?: string;
}>;

export function LanguageProvider({ children, initialSearch }: LanguageProviderProps) {
  const [language, setSelection] = useState(() => {
    const search = initialSearch ?? (typeof window === 'undefined' ? '' : window.location.search);
    const navigatorLanguage = typeof navigator === 'undefined' ? '' : navigator.language;
    return resolveInitialLanguage(search, readStoredLanguage(), navigatorLanguage);
  });
  current = language;
  const { tag, effectiveCode } = language;

  const setLanguage = useCallback<LanguageContextValue['setLanguage']>((languageTag, gender) => {
    const locale = supportedLocale(languageTag);
    if (!locale) return;
    const next = selection(locale, gender);
    current = next;
    storeLanguage(next.tag === 'he' ? next.effectiveCode : next.tag);
    setSelection(next);
  }, []);

  // The document shipped as `<html lang="en" >`; assistive tech reads the whole page in that
  // language until the root element is told otherwise.
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.lang = tag;
    document.documentElement.dir = isRtlLanguage(effectiveCode) ? 'rtl' : 'ltr';
  }, [tag, effectiveCode]);

  const value = useMemo(() => buildValue(effectiveCode, setLanguage), [effectiveCode, setLanguage]);
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

/** Translator for the active language plus the switcher. Renders English outside a provider. */
export function useTranslator(): LanguageContextValue {
  return useContext(LanguageContext);
}
