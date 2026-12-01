import { afterEach, expect, test } from 'bun:test';

import {
  PARTICIPANT_CONTEXT_STORAGE_KEY,
  PARTICIPANT_CSRF_STORAGE_KEY,
  type ParticipantSessionContext,
  readParticipantSessionContext,
  storeParticipantSessionContext,
} from '@/lib/participant-access';
import { keepParticipantSessionAlive } from '@/lib/participant-access-guard';

const savedFetch = globalThis.fetch;

afterEach(() => {
  window.sessionStorage.removeItem(PARTICIPANT_CONTEXT_STORAGE_KEY);
  window.sessionStorage.removeItem(PARTICIPANT_CSRF_STORAGE_KEY);
  Object.defineProperty(globalThis, 'fetch', { configurable: true, value: savedFetch, writable: true });
});

const session = (csrfToken: string, resourceId: string): ParticipantSessionContext => ({
  csrfToken,
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  formKind: 'QUESTIONNAIRE',
  participantId: 'p1',
  resourceId,
  studyId: 's1',
  studyToday: '2026-12-01',
});

// The keepalive of form A finds A's session reopened elsewhere, but its answer arrives after this tab opened form B.
test('a late reopened session never replaces the session this tab took up meanwhile', async () => {
  storeParticipantSessionContext(session('csrf-a', 'qa'));
  let answer: (response: Response) => void = () => {};
  Object.defineProperty(globalThis, 'fetch', {
    configurable: true,
    value: (_url: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      // This tab's own session for form A has expired.
      if (headers.has('X-Chronicle-Form-CSRF')) return Promise.resolve(new Response('', { status: 401 }));
      return new Promise<Response>((resolve) => {
        answer = resolve;
      });
    },
    writable: true,
  });

  const result = keepParticipantSessionAlive();
  await new Promise((resolve) => setTimeout(resolve, 0));
  storeParticipantSessionContext(session('csrf-b', 'qb'));
  answer(Response.json(session('csrf-a2', 'qa')));

  expect(await result).toBe('unavailable');
  expect(readParticipantSessionContext()?.csrfToken).toBe('csrf-b');
  expect(window.sessionStorage.getItem(PARTICIPANT_CSRF_STORAGE_KEY)).toBe('csrf-b');
});

test('a reopened session for the same form is adopted when nothing changed meanwhile', async () => {
  storeParticipantSessionContext(session('csrf-a', 'qa'));
  Object.defineProperty(globalThis, 'fetch', {
    configurable: true,
    value: (_url: string, init?: RequestInit) =>
      Promise.resolve(
        new Headers(init?.headers).has('X-Chronicle-Form-CSRF')
          ? new Response('', { status: 401 })
          : Response.json(session('csrf-a2', 'qa')),
      ),
    writable: true,
  });

  expect(await keepParticipantSessionAlive()).toBe('active');
  expect(readParticipantSessionContext()?.csrfToken).toBe('csrf-a2');
});
