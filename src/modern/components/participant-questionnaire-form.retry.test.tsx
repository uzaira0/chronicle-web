import { afterEach, describe, expect, setSystemTime, test } from 'bun:test';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';

import { storeParticipantSessionContext } from '@/lib/participant-access';
import { installRelativeRequest, routeFetch } from '@/test/http-fixtures';
import { createApiStore } from '@/test/study-operations-store';

import { ParticipantQuestionnaireForm } from './participant-questionnaire-form';

const savedFetch = globalThis.fetch;

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' }, status: 200 });
}

afterEach(() => {
  cleanup();
  setSystemTime();
  window.sessionStorage.clear();
  Object.defineProperty(globalThis, 'fetch', { configurable: true, value: savedFetch, writable: true });
});

describe('ParticipantQuestionnaireForm retry after a failed submit', () => {
  async function keysForRetry(changeAnswer: boolean, remount = false, newDay = false, quota = false) {
    window.location.href = 'http://localhost/';
    setSystemTime(new Date('1970-01-02T03:00:00Z'));
    storeParticipantSessionContext({
      csrfToken: 'form-csrf',
      expiresAt: '2099-01-01T00:00:00Z',
      formKind: 'QUESTIONNAIRE',
      studyId: 's1',
      participantId: 'p1',
      resourceId: 'q1',
      studyToday: '2027-04-03',
    });
    let studyToday = '2027-04-03';
    const sentDays: (string | null)[] = [];
    const postKeys: (string | null)[] = [];
    Object.defineProperty(globalThis, 'fetch', {
      configurable: true,
      value: routeFetch({
        'GET /chronicle/v3/participant-access/session': () =>
          jsonResponse({
            csrfToken: 'form-csrf',
            expiresAt: '2099-01-01T00:00:00Z',
            formKind: 'QUESTIONNAIRE',
            participantId: 'p1',
            resourceId: 'q1',
            studyId: 's1',
            studyToday,
          }),
        'POST /chronicle/v3/survey/s1/participant/p1/questionnaire/q1': (request) => {
          sentDays.push(request.headers.get('X-Chronicle-Form-Date'));
          postKeys.push(request.headers.get('Idempotency-Key'));
          return new Response(postKeys.length === 1 ? 'gateway timeout' : '', {
            status: postKeys.length === 1 ? 504 : 200,
          });
        },
        'GET /chronicle/v3/survey/s1/questionnaire/q1': () =>
          jsonResponse({
            id: 'q1',
            questions: [{ choices: ['Daily', 'Never'], title: 'How often?' }],
            title: 'Habits',
          }),
      }),
      writable: true,
    });

    const store = createApiStore();
    const form = (
      <Provider store={store}>
        <ParticipantQuestionnaireForm participantId="p1" questionnaireId="q1" studyId="s1" />
      </Provider>
    );
    render(form);

    fireEvent.click(await screen.findByLabelText('Daily'));
    const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Submit responses' }));
    if (quota) {
      const storage = window.sessionStorage;
      const blocked = {
        getItem: (key: string) => storage.getItem(key),
        setItem: () => {
          throw new DOMException('quota', 'QuotaExceededError');
        },
      };
      Object.defineProperty(window, 'sessionStorage', { configurable: true, value: blocked });
      try {
        submit();
        expect((await screen.findByRole('alert')).textContent).toContain('storage');
        expect(screen.getByLabelText('Daily')).toHaveProperty('checked', true);
        expect(postKeys).toHaveLength(0);
      } finally {
        Object.defineProperty(window, 'sessionStorage', { configurable: true, value: storage });
      }
    }
    submit();
    await waitFor(() => expect(postKeys).toHaveLength(1));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Submit responses' })).toHaveProperty('disabled', false),
    );
    if (remount) {
      cleanup();
      studyToday = '2027-04-04';
      storeParticipantSessionContext({
        csrfToken: 'form-csrf',
        expiresAt: '2099-01-01T00:00:00Z',
        formKind: 'QUESTIONNAIRE',
        studyId: 's1',
        participantId: 'p1',
        resourceId: 'q1',
        studyToday: '2027-04-04',
      });
      render(form);
      const dateChoice = newDay ? 'Start a response for 2027-04-04' : 'File a response for 2027-04-03';
      fireEvent.click(await screen.findByRole('button', { name: dateChoice }));
      fireEvent.click(await screen.findByLabelText(changeAnswer ? 'Never' : 'Daily'));
    } else if (changeAnswer) fireEvent.click(screen.getByLabelText('Never'));
    submit();
    await waitFor(() => expect(postKeys).toHaveLength(2));
    expect(postKeys[0]).toBeTruthy();
    expect(sentDays).toEqual(['2027-04-03', newDay ? '2027-04-04' : '2027-04-03']);
    return postKeys;
  }

  test('reuses the same Idempotency-Key for the retry of one logical submission', async () => {
    const [first, retry] = await keysForRetry(false);
    expect(retry).toBe(first);
  });

  test('keeps the Idempotency-Key after answers change following an unacknowledged commit', async () => {
    const [first, retry] = await keysForRetry(true);
    expect(retry).toBeTruthy();
    expect(retry).toBe(first);
  });

  test('keeps the Idempotency-Key after remounting and changing answers following an unacknowledged commit', async () => {
    const [first, retry] = await keysForRetry(true, true);
    expect(retry).toBe(first);
  });

  test('a new response after an unconfirmed previous day uses the new date and its own key', async () => {
    const [first, second] = await keysForRetry(true, true, true);
    expect(second).not.toBe(first);
  });

  test('storage quota failure keeps answers and retries the write before sending', async () => {
    await keysForRetry(false, false, false, true);
  });

  test.each([
    [401, /Ask your study team to check your participation or provide a fresh link/],
    [403, /Ask your study team to check your participation or provide a fresh link/],
    [422, /Select one answer only/],
    [429, /server is temporarily busy or unavailable/],
    [503, /server is temporarily busy or unavailable/],
    ['transport', /could not reach the server; check your connection and try again/],
  ])('shows submission recovery for %s and retains answers', async (failure, message) => {
    const restoreRequest = installRelativeRequest();
    storeParticipantSessionContext({
      csrfToken: 'form-csrf',
      expiresAt: '2099-01-01T00:00:00Z',
      formKind: 'QUESTIONNAIRE',
      participantId: 'p1',
      resourceId: 'q1',
      studyToday: '2027-04-03',
      studyId: 's1',
    });
    globalThis.fetch = routeFetch({
      'GET /chronicle/v3/participant-access/session': () =>
        jsonResponse({
          csrfToken: 'form-csrf',
          expiresAt: '2099-01-01T00:00:00Z',
          formKind: 'QUESTIONNAIRE',
          participantId: 'p1',
          resourceId: 'q1',
          studyId: 's1',
          studyToday: '2027-04-03',
        }),
      'POST /chronicle/v3/survey/s1/participant/p1/questionnaire/q1': () => {
        if (typeof failure !== 'number') throw new TypeError('Failed to fetch');
        return Response.json({ message: 'Select one answer only.' }, { status: failure });
      },
      'GET /chronicle/v3/survey/s1/questionnaire/q1': () =>
        jsonResponse({ id: 'q1', questions: [{ choices: ['Daily', 'Never'], title: 'How often?' }], title: 'Habits' }),
    });
    const store = createApiStore();
    try {
      render(
        <Provider store={store}>
          <ParticipantQuestionnaireForm participantId="p1" questionnaireId="q1" studyId="s1" />
        </Provider>,
      );
      const answer = await screen.findByLabelText<HTMLInputElement>('Daily');
      fireEvent.click(answer);
      fireEvent.click(screen.getByRole('button', { name: 'Submit responses' }));
      expect(await screen.findByText(message)).toBeTruthy();
      expect(answer.checked).toBe(true);
    } finally {
      cleanup();
      restoreRequest();
    }
  });
});
