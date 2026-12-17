import { afterAll, afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { DASHBOARD_LOGIN_RATE_LIMITED_MESSAGE, requestDashboardLogin } from '@/lib/bootstrap-auth';
import { installBrowserEnv, uninstallBrowserEnv } from '@/test/browser-env';
import { createApiStore } from '@/test/study-operations-store';
import { studyOperationsApi } from './study-operations-api';

const savedFetch = globalThis.fetch;
const clock = spyOn(performance, 'now');
beforeEach(() => {
  installBrowserEnv({ url: 'http://localhost/' });
});
afterAll(() => {
  clock.mockRestore();
});
afterEach(() => {
  globalThis.fetch = savedFetch;
  uninstallBrowserEnv();
  clock.mockReset();
});

test('a throttled dashboard login retains its message and does not replay a password early', async () => {
  let calls = 0;
  globalThis.fetch = (() => {
    calls++;
    return Promise.resolve(new Response(null, { status: 429, headers: { 'Retry-After': '120' } }));
  }) as unknown as typeof fetch;
  for (const [now, expected] of [
    [0, 1],
    [119_999, 1],
    [120_000, 2],
  ] as const) {
    clock.mockReturnValue(now);
    const error = await requestDashboardLogin('private-sentinel').catch((cause: unknown) => cause);
    expect(error).toEqual(new Error(DASHBOARD_LOGIN_RATE_LIMITED_MESSAGE));
    expect(calls).toBe(expected);
  }
  expect(localStorage.length).toBe(1);
  const key = localStorage.key(0) ?? '';
  expect(key + localStorage.getItem(key)).not.toContain('private-sentinel');
});

test('RTK Query shares one route wait across IDs and a typed outage also blocks the CSRF transport', async () => {
  clock.mockReturnValue(0);
  const store = createApiStore();
  const { getStudySummary, getStudyLimits, getStudySettings } = studyOperationsApi.endpoints;
  const paths: string[] = [];
  globalThis.fetch = ((input: RequestInfo | URL) => {
    paths.push(new Request(input).url);
    return Promise.resolve(
      Response.json(paths.length === 1 ? { type: 'other' } : { type: 'SERVICE_UNAVAILABLE' }, {
        status: 503,
        headers: { 'Retry-After': '5' },
      }),
    );
  }) as typeof fetch;
  try {
    await store.dispatch(getStudySummary.initiate('study-one'));
    await store.dispatch(getStudySummary.initiate('study-two'));
    expect(paths).toHaveLength(1);
    await store.dispatch(getStudySettings.initiate('study-two'));
    expect(paths).toHaveLength(2);
    const download = await store.dispatch(
      studyOperationsApi.endpoints.downloadQuestionnaireResponses.initiate({
        studyId: 'study-one',
        questionnaireId: 'q',
      }),
    );
    expect(download).toMatchObject({ error: { status: 503 } });
    await store.dispatch(getStudyLimits.initiate('study-one'));
    expect(paths).toHaveLength(2);
    clock.mockReturnValue(5000);
    await store.dispatch(getStudyLimits.initiate('study-three'));
    expect(paths).toHaveLength(3);
  } finally {
    store.dispatch(studyOperationsApi.util.resetApiState());
  }
});

test('shared API key reads wait together while separate alert actions remain independent', async () => {
  clock.mockReturnValue(0);
  const store = createApiStore();
  const { listStudyApiKeys, listEnrolledDeviceKeys, changeParticipantAlert } = studyOperationsApi.endpoints;
  const paths: string[] = [];
  globalThis.fetch = ((input: RequestInfo | URL) => {
    paths.push(new URL(new Request(input).url).pathname);
    return Promise.resolve(new Response(null, { status: 429, headers: { 'Retry-After': '5' } }));
  }) as typeof fetch;
  try {
    await store.dispatch(listStudyApiKeys.initiate('s'));
    await store.dispatch(listEnrolledDeviceKeys.initiate({ studyId: 's', participantId: 'p' }));
    for (const action of ['clear', 'clear', 'acknowledge'] as const) {
      await store.dispatch(changeParticipantAlert.initiate({ studyId: 's', alertId: 'a', action }));
    }
    expect(paths).toEqual([
      '/chronicle/api/web/study/s/api-keys',
      '/chronicle/api/web/compliance/study/s/alerts/a/clear',
      '/chronicle/api/web/compliance/study/s/alerts/a/acknowledge',
    ]);
  } finally {
    store.dispatch(studyOperationsApi.util.resetApiState());
  }
});
