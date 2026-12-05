import { afterEach, describe, expect, test } from 'bun:test';
import { cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import { createTranslator, LanguageProvider, sentenceStart, sourceBuilds } from '@/i18n';
import { type CollectionSourceDescriptor, OFFERED_ANDROID_SOURCES, OFFERED_IOS_SOURCES } from '@/lib/study-constants';

function source(id: string): CollectionSourceDescriptor {
  const found = [...OFFERED_ANDROID_SOURCES, ...OFFERED_IOS_SOURCES].find((candidate) => candidate.value === id);
  if (!found) throw new Error(`no source ${id}`);
  return found;
}

/** The translator of `language`, with that language also on screen (list joining follows the screen). */
function screenIn(language: string) {
  cleanup();
  render(createElement(LanguageProvider, { initialSearch: `?lang=${language}` }));
  return createTranslator(language).t;
}

// English last, so later files start from the default language.
afterEach(() => {
  screenIn('en');
  cleanup();
});

describe('sentenceStart', () => {
  test('raises a lowercase first letter and leaves words cased inside alone', () => {
    expect(sentenceStart('aplicación de Google Play')).toBe('Aplicación de Google Play');
    expect(sentenceStart('solo versión de investigación')).toBe('Solo versión de investigación');
    expect(sentenceStart('iPhone research build (TestFlight) only')).toBe('iPhone research build (TestFlight) only');
    expect(sentenceStart('iOS lock and display notifications')).toBe('iOS lock and display notifications');
    expect(sentenceStart('Google Play app')).toBe('Google Play app');
    expect(sentenceStart('')).toBe('');
  });
});

describe('sourceBuilds', () => {
  test('names the builds that collect a source, as the start of a line, in English', () => {
    const t = screenIn('en');
    expect(sourceBuilds(t, source('ios_pedometer'))).toBe('iPhone research build (TestFlight) only');
    expect(sourceBuilds(t, source('ios_screen_time'))).toBe('App Store app and iPhone research build (TestFlight)');
    expect(sourceBuilds(t, source('android_usage_events'))).toBe(
      'Google Play app, Amazon app, and Android research build',
    );
  });

  test('names them in Spanish with the first letter raised and brand names kept', () => {
    const t = screenIn('es');
    expect(sourceBuilds(t, source('ios_pedometer'))).toBe('Solo versión de investigación para iPhone (TestFlight)');
    expect(sourceBuilds(t, source('android_usage_events'))).toBe(
      'Aplicación de Google Play, aplicación de Amazon y versión de investigación para Android',
    );
  });
});
