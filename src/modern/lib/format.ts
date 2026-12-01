import { getBaseLanguageCode, getCurrentLanguage } from '@/i18n';

/** One formatter per language and style: a long table formats many values, and building one per value is slow. */
const displayFormatters = new Map<string, Intl.DateTimeFormat>();
function displayFormatter(language: string, withTime: boolean): Intl.DateTimeFormat {
  const key = `${language}|${withTime}`;
  let formatter = displayFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(
      language,
      withTime ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' },
    );
    displayFormatters.set(key, formatter);
  }
  return formatter;
}

/** Dates read in the language on screen, not the browser's locale. */
function displayLanguage(): string {
  return getBaseLanguageCode(getCurrentLanguage());
}

const MAX_CACHE_SIZE = 1000;
const dateCache = new Map<string, string>();
const dateTimeCache = new Map<string, string>();

/**
 * Memoizes results to avoid expensive operations.
 * Uses a bounded cache to prevent memory leaks in long-running sessions.
 */
function memoize<T>(value: string, op: (v: string) => T, cache: Map<string, T>): T {
  const cached = cache.get(value);
  if (cached !== undefined) return cached;

  const result = op(value);

  if (cache.size >= MAX_CACHE_SIZE) {
    const firstKey = cache.keys().next().value;
    if (firstKey !== undefined) cache.delete(firstKey);
  }
  cache.set(value, result);
  return result;
}

export function parseDisplayDate(value: string): Date {
  // Date-only values are local calendar dates; offset date-times remain instants.
  return new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value);
}

/** A medium date in the language on screen, or in [locale] when a page renders in its own language. */
export function formatDisplayDate(value: string, locale?: string) {
  const language = locale ?? displayLanguage();
  return memoize(
    `${language}|${value}`,
    () => {
      const parsed = parseDisplayDate(value);
      return Number.isNaN(parsed.getTime()) ? value : displayFormatter(language, false).format(parsed);
    },
    dateCache,
  );
}

export function formatDisplayDateTime(value: string) {
  const language = displayLanguage();
  return memoize(
    `${language}|${value}`,
    () => {
      const parsed = parseDisplayDate(value);
      return Number.isNaN(parsed.getTime()) ? value : displayFormatter(language, true).format(parsed);
    },
    dateTimeCache,
  );
}

/** `YYYY-MM-DD` in the viewer's time zone, the format date inputs use. */
export function localDay(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
export function studyNow(clockOriginMs: number | undefined): Date {
  return clockOriginMs === undefined ? new Date() : new Date(clockOriginMs + performance.now());
}

export function studyFormatter(
  locale: string,
  options: Intl.DateTimeFormatOptions,
  instant: number,
): Intl.DateTimeFormat {
  try {
    return new Intl.DateTimeFormat(locale, options);
  } catch (error) {
    if (!(error instanceof RangeError) || options.timeZone !== 'America/Coyhaique' || instant < 0) throw error;
    // IANA tzdata 2025b: Aysén followed Santiago from 1970 until 2025-03-20, then adopted permanent UTC−03.
    const timeZone = instant < Date.UTC(2025, 2, 20, 3) ? 'America/Santiago' : 'Etc/GMT+3';
    return new Intl.DateTimeFormat(locale, { ...options, timeZone });
  }
}

/** Move by civil days in the study calendar, including dates with a repeated hour or missing midnight. */
export function studyDay(date: Date, timeZone: string, dayOffset = 0): string {
  const day = studyFormatter(
    'sv-SE',
    {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      timeZone,
    },
    date.getTime(),
  ).format(date);
  return shiftCalendarDay(day, dayOffset);
}

export function shiftCalendarDay(day: string, dayOffset: number): string {
  const calendar = new Date(`${day}T00:00:00Z`);
  calendar.setUTCDate(calendar.getUTCDate() + dayOffset);
  return calendar.toISOString().slice(0, 10);
}

export function isReversedDateRange(start: string, end: string): boolean {
  return Boolean(start && end && start > end);
}
