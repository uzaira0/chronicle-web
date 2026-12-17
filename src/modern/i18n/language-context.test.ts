import { describe, expect, test } from 'bun:test';
import { cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import { fetchWithCsrf, studyOperationsApi } from '@/state/study-operations-api';
import { withBlockedStorage } from '@/test/browser-env';
import { routeFetch } from '@/test/http-fixtures';
import { createApiStore } from '@/test/study-operations-store';

import { getCurrentLanguage, LanguageProvider, resolveInitialLanguage } from './language-context';

describe('resolveInitialLanguage', () => {
  test('an explicit ?lang= (with ?gender=) on the participant link wins', () => {
    expect(resolveInitialLanguage('?lang=he&gender=female', 'es', 'de-DE').effectiveCode).toBe('he-female');
    expect(resolveInitialLanguage('?lang=es', 'de', 'en-US').effectiveCode).toBe('es');
  });

  test('an unknown ?lang= is ignored in favour of the stored choice, then the browser language', () => {
    expect(resolveInitialLanguage('?lang=xx', 'sv', 'de-DE').effectiveCode).toBe('sv');
    expect(resolveInitialLanguage('?lang=xx', null, 'de-DE').effectiveCode).toBe('de');
  });

  test('preserves a region from the selected link, storage or browser and rejects malformed tags', () => {
    expect(resolveInitialLanguage('?lang=es-CL', 'de', 'en-US')).toEqual({ tag: 'es-CL', effectiveCode: 'es' });
    expect(resolveInitialLanguage('?lang=es%0D%0A', 'es-ar', 'en-US').tag).toBe('es-AR');
    expect(resolveInitialLanguage('', 'invalid value', 'de-AT').tag).toBe('de-AT');
    expect(resolveInitialLanguage('?lang=he-Male', 'es', 'en-US').tag).toBe('es');
    expect(resolveInitialLanguage('', 'he-female', 'en-US')).toEqual({ tag: 'he', effectiveCode: 'he-female' });
  });

  test('?lang=en-XA selects the dev pseudo-locale', () => {
    expect(resolveInitialLanguage('?lang=en-XA', 'es', 'de-DE').effectiveCode).toBe('en-XA');
  });

  test('falls back to English when nothing matches a supported table', () => {
    expect(resolveInitialLanguage('', null, 'fr-FR').effectiveCode).toBe('en');
  });
});

// A participant whose browser blocks site data (private mode, strict tracking settings) makes every storage read
// throw: the page still opens, in the link's or the browser's language, as if nothing had been stored.
describe('LanguageProvider with blocked storage', () => {
  test.each([
    ['', 'en'],
    ['?lang=es', 'es'],
  ])('a blocked stored-language read with link %j opens in %s', (search, expected) => {
    try {
      withBlockedStorage(() => render(createElement(LanguageProvider, { initialSearch: search }, 'page')));
      expect(new Intl.Locale(document.documentElement.lang).language).toBe(expected);
      expect(getCurrentLanguage()).toBe(expected);
    } finally {
      cleanup();
      render(createElement(LanguageProvider, { initialSearch: '?lang=en' }, null));
      cleanup();
    }
  });
});

test.each([
  ['?lang=es-CL', 'es', 'es-CL'],
  ['?lang=he&gender=female', 'he-female', 'he'],
  ['?lang=he-IL&gender=female', 'he-female', 'he-IL'],
])('both request paths send the selected language for %s', async (search, table, tag) => {
  const original = globalThis.fetch;
  const store = createApiStore();
  const sent: (string | null)[] = [];
  const respond = (request: Request) => {
    sent.push(request.headers.get('Accept-Language'));
    return Response.json('ACTIVE');
  };
  try {
    globalThis.fetch = routeFetch({
      'GET /chronicle/api/web/study/s/lifecycle': respond,
      'GET /chronicle/api/web/study/s': respond,
    });
    render(createElement(LanguageProvider, { initialSearch: search }, null));
    expect(getCurrentLanguage()).toBe(table);
    expect(document.documentElement.lang).toBe(tag);
    await store.dispatch(studyOperationsApi.endpoints.getStudyLifecycleStatus.initiate('s')).unwrap();
    await fetchWithCsrf('/chronicle/api/web/study/s');
    expect(sent).toEqual([tag, tag]);
  } finally {
    globalThis.fetch = original;
    store.dispatch(studyOperationsApi.util.resetApiState());
    cleanup();
    render(createElement(LanguageProvider, { initialSearch: '?lang=en' }, null));
  }
});
