import { afterEach, describe, expect, test } from 'bun:test';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import {
  PARTICIPANT_CONTEXT_STORAGE_KEY,
  PARTICIPANT_CSRF_STORAGE_KEY,
  type ParticipantSessionContext,
  storeParticipantSessionContext,
} from '@/lib/participant-access';
import { PARTICIPANT_KEEP_ALIVE_MS } from '@/lib/participant-access-guard';
import { studyOperationsApi } from '@/state/study-operations-api';
import { leaveIsBlocked } from '@/test/browser-env';
import { installRelativeRequest, routeFetch } from '@/test/http-fixtures';
import { createApiStore } from '@/test/study-operations-store';

import { ParticipantQuestionnaireForm } from './participant-questionnaire-form';
import { ParticipantSurveyForm } from './participant-survey-form';

const savedFetch = globalThis.fetch;

afterEach(() => {
  cleanup();
  window.sessionStorage.removeItem(PARTICIPANT_CONTEXT_STORAGE_KEY);
  window.sessionStorage.removeItem(PARTICIPANT_CSRF_STORAGE_KEY);
  Object.defineProperty(globalThis, 'fetch', { configurable: true, value: savedFetch, writable: true });
});

describe('participant session keepalive', () => {
  test.each([401, 403])(
    'keeps answers through inactive access (%s) and offline checks, then clears the banner after recovery',
    async (status) => {
      window.location.href = 'http://localhost/';
      const context = {
        csrfToken: 'test-csrf',
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        formKind: 'QUESTIONNAIRE',
        participantId: 'p1',
        resourceId: 'q1',
        studyToday: '2026-10-18',
        studyId: 's1',
      } as const;
      storeParticipantSessionContext(context);
      let keepaliveCalls = 0;
      Object.defineProperty(globalThis, 'fetch', {
        configurable: true,
        value: routeFetch({
          'GET /chronicle/v3/survey/s1/questionnaire/q1': (request) => {
            expect(request.headers.get('X-Chronicle-Form-CSRF')).toBe('test-csrf');
            return Response.json({
              id: 'q1',
              questions: [{ choices: ['Daily', 'Never'], title: 'How often?' }],
              title: 'Habits',
            });
          },
          'GET /chronicle/v3/participant-access/session': (request) => {
            // No other tab has reopened the link, so the browser holds no session to adopt.
            if (request.headers.get('X-Chronicle-Form-CSRF') !== 'test-csrf') return new Response('', { status: 401 });
            keepaliveCalls += 1;
            if (keepaliveCalls === 1) return new Response('', { status });
            if (keepaliveCalls === 2) throw new TypeError('offline');
            return Response.json(context);
          },
        }),
        writable: true,
      });

      const store = createApiStore();
      render(
        <Provider store={store}>
          <ParticipantQuestionnaireForm participantId="p1" questionnaireId="q1" studyId="s1" />
        </Provider>,
      );

      const daily = await screen.findByLabelText<HTMLInputElement>('Daily');
      fireEvent.click(daily);
      await screen.findByText('Participant Access Is No Longer Active');
      expect(screen.getByText(/Ask your study team to check your participation or provide a fresh link/)).toBeTruthy();
      expect(daily.checked).toBe(true);

      fireEvent.click(screen.getByRole('button', { name: 'Check Again' }));
      await screen.findByText('Unable to Confirm Participant Session');
      expect(daily.checked).toBe(true);

      fireEvent.click(screen.getByRole('button', { name: 'Check Again' }));
      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
      expect(daily.checked).toBe(true);
      expect(keepaliveCalls).toBe(3);
    },
  );

  // A read with this tab's CSRF falls back to the browser's newest session once the tab's own one is gone, so it
  // said 'active' while every submit still got 401. The participant reopens the link in another tab, as the
  // banner asks; Check again adopts that session only when it is this form's, without remounting the draft.
  test('Check again adopts the session reopened for this form in another tab, and the draft then submits', async () => {
    window.location.href = 'http://localhost/';
    const scope = { formKind: 'QUESTIONNAIRE', participantId: 'p1', resourceId: 'q1', studyId: 's1' } as const;
    const session = (csrfToken: string, resourceId: string): ParticipantSessionContext => ({
      ...scope,
      csrfToken,
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      resourceId,
      studyToday: '2026-10-18',
    });
    storeParticipantSessionContext(session('tab-csrf', 'q1'));
    // The session the browser cookie holds; the tab's own session has lapsed.
    let browserSession: ParticipantSessionContext | null = null;
    let questionnaireLoaded = false;
    const writes: (string | null)[] = [];
    let bootstrapReruns = 0;
    const rerun = () => {
      bootstrapReruns += 1;
    };
    window.addEventListener(PARTICIPANT_CONTEXT_STORAGE_KEY, rerun);
    const restoreRequest = installRelativeRequest();
    Object.defineProperty(globalThis, 'fetch', {
      configurable: true,
      value: routeFetch({
        'GET /chronicle/v3/survey/s1/questionnaire/q1': () => {
          if (!questionnaireLoaded) {
            questionnaireLoaded = true;
            return Response.json({
              id: 'q1',
              questions: [{ choices: ['Daily'], title: 'How often?' }],
              title: 'Habits',
            });
          }
          return new Response(null, { status: browserSession?.resourceId === 'q1' ? 204 : 401 });
        },
        'GET /chronicle/v3/participant-access/session': (request) => {
          const csrf = request.headers.get('X-Chronicle-Form-CSRF');
          const live = browserSession && (csrf === null || csrf === browserSession.csrfToken);
          return live ? Response.json(browserSession) : new Response('', { status: 401 });
        },
        'POST /chronicle/v3/survey/s1/participant/p1/questionnaire/q1': (request) => {
          const csrf = request.headers.get('X-Chronicle-Form-CSRF');
          writes.push(csrf);
          return csrf === browserSession?.csrfToken ? Response.json({}) : new Response('', { status: 401 });
        },
      }),
      writable: true,
    });
    const store = createApiStore();
    try {
      render(
        <Provider store={store}>
          <ParticipantQuestionnaireForm participantId="p1" questionnaireId="q1" studyId="s1" />
        </Provider>,
      );
      const daily = await screen.findByLabelText<HTMLInputElement>('Daily');
      fireEvent.click(daily);
      await screen.findByText('Participant Access Is No Longer Active');

      browserSession = session('other-form-csrf', 'q2');
      fireEvent.click(screen.getByRole('button', { name: 'Check Again' }));
      await screen.findByText('Participant Access Is No Longer Active');

      browserSession = session('reopened-csrf', 'q1');
      fireEvent.click(screen.getByRole('button', { name: 'Check Again' }));
      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
      expect(daily.checked).toBe(true);

      fireEvent.click(screen.getByRole('button', { name: 'Submit Responses' }));
      await screen.findByText('Thank You');
      expect(writes).toEqual(['reopened-csrf']);
      expect(bootstrapReruns).toBe(0);
    } finally {
      window.removeEventListener(PARTICIPANT_CONTEXT_STORAGE_KEY, rerun);
      cleanup();
      store.dispatch(studyOperationsApi.util.resetApiState());
      restoreRequest();
    }
  });

  // The pilot daily survey (APP_USAGE) keeps its own session alive every five minutes through the
  // app-usage route, and an offline, then refused, then restored session never loses the entered answer.
  test('the daily app-usage survey keeps its answer through offline and refused keepalives, then submits', async () => {
    window.location.href = 'http://localhost/';
    const context = {
      csrfToken: 'survey-csrf',
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      formKind: 'APP_USAGE',
      participantId: 'p1',
      studyId: 's1',
    } as const;
    storeParticipantSessionContext(context);
    const keepalives: string[] = [];
    const outcomes: (() => Response)[] = [
      () => Response.json(context),
      () => {
        throw new TypeError('offline');
      },
      () => new Response('', { status: 403 }),
      () => Response.json(context),
    ];
    const writes: { body: unknown; csrf: string | null }[] = [];
    const block = { start: '2026-06-01T00:00:00-04:00', end: '2026-06-02T00:00:00-04:00' };
    const restoreRequest = installRelativeRequest();
    Object.defineProperty(globalThis, 'fetch', {
      configurable: true,
      value: routeFetch({
        'GET /chronicle/v3/survey/s1/participant/p1/app-usage': () =>
          Response.json({
            apps: [{ appLabel: 'YouTube', appPackageName: 'com.google.android.youtube', blocks: [block] }],
            date: '2026-06-01',
            state: 'UNANSWERED',
            timeZone: 'America/Santiago',
          }),
        'GET /chronicle/v3/survey/s1/participant/p1/app-usage/days': () =>
          Response.json({ days: [], timeZone: 'America/Santiago', today: '2026-06-02' }),
        'GET /chronicle/v3/participant-access/session': (request) => {
          // No other tab has reopened the link, so the browser holds no session to adopt.
          if (!request.headers.has('X-Chronicle-Form-CSRF')) return new Response('', { status: 401 });
          keepalives.push(request.headers.get('X-Chronicle-Form-CSRF') ?? '');
          const outcome = outcomes[keepalives.length - 1];
          if (!outcome) throw new Error('Unexpected extra keepalive');
          return outcome();
        },
        'POST /chronicle/v3/survey/s1/participant/p1/app-usage': async (request) => {
          writes.push({ body: await request.json(), csrf: request.headers.get('X-Chronicle-Form-CSRF') });
          return Response.json({});
        },
      }),
      writable: true,
    });
    // The keepalive interval is captured and fired by hand: the five-minute period is asserted, not waited for.
    const intervals: { delay: number | undefined; run: () => void }[] = [];
    const savedSetIntervalDescriptor = Object.getOwnPropertyDescriptor(window, 'setInterval');
    const savedSetInterval = window.setInterval.bind(window);
    window.setInterval = ((handler: () => void, delay?: number) => {
      intervals.push({ delay, run: handler });
      return savedSetInterval(() => undefined, 3_600_000);
    }) as typeof window.setInterval;
    const fiveMinutes = async () => {
      const keepAlive = intervals.filter(({ delay }) => delay === PARTICIPANT_KEEP_ALIVE_MS).at(-1);
      if (!keepAlive) throw new Error('No five-minute keepalive interval is running');
      await act(async () => {
        keepAlive.run();
        await Promise.resolve();
      });
    };
    const store = createApiStore();
    try {
      render(
        <Provider store={store}>
          <ParticipantSurveyForm date="2026-06-01" participantId="p1" studyId="s1" />
        </Provider>,
      );
      const child = () => screen.getByLabelText<HTMLInputElement>('Study Participant');
      fireEvent.click(await screen.findByLabelText('Study Participant'));
      await waitFor(() => expect(keepalives).toHaveLength(1));
      expect(PARTICIPANT_KEEP_ALIVE_MS).toBe(5 * 60_000);
      expect(screen.queryByRole('alert')).toBeNull();
      expect(leaveIsBlocked()).toBe(true);

      await fiveMinutes();
      await screen.findByText('Unable to Confirm Participant Session');
      await fiveMinutes();
      await screen.findByText('Participant Access Is No Longer Active');
      expect(child().checked).toBe(true);
      await fiveMinutes();
      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
      expect(keepalives).toEqual(['survey-csrf', 'survey-csrf', 'survey-csrf', 'survey-csrf']);
      expect(child().checked).toBe(true);
      expect(leaveIsBlocked()).toBe(true);

      fireEvent.click(screen.getByRole('button', { name: 'Submit Survey' }));
      await screen.findByText('Thank You');
      expect(writes).toEqual([
        {
          body: [
            { appPackageName: 'com.google.android.youtube', blockStart: block.start, users: ['Study Participant'] },
          ],
          csrf: 'survey-csrf',
        },
      ]);
      await waitFor(() => expect(leaveIsBlocked()).toBe(false));
    } finally {
      cleanup();
      store.dispatch(studyOperationsApi.util.resetApiState());
      if (savedSetIntervalDescriptor) Object.defineProperty(window, 'setInterval', savedSetIntervalDescriptor);
      else Reflect.deleteProperty(window, 'setInterval');
      restoreRequest();
    }
  });
});
