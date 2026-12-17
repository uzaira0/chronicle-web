import { afterAll, afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { installBrowserEnv, uninstallBrowserEnv, withBlockedStorage } from '@/test/browser-env';
import { fetch as request } from './retry-after';

const originalFetch = globalThis.fetch;
const clock = spyOn(performance, 'now');
const url = 'https://server.test/chronicle/study/private-study/participant/private-id?accessCode=private-code';
const preview = { operation: 'enrollmentPreview' };
const status = { operation: 'status' };

beforeEach(() => {
  clock.mockReturnValue(0);
  localStorage.clear();
});
afterEach(() => {
  localStorage.clear();
  globalThis.fetch = originalFetch;
});
afterAll(() => clock.mockRestore());

function respond(reply: (attempt: number) => Response) {
  let calls = 0;
  globalThis.fetch = (() => Promise.resolve(reply(++calls))) as unknown as typeof fetch;
  return () => calls;
}

test.each([
  ['Wed, 16 Dec 2026 12:02:00 GMT', 'Wed, 16 Dec 2026 12:00:00 GMT', 120_000],
  ['Wed, 16 Dec 2026 12:02:00 GMT', '', 60_000],
  ['Wed, 16 Dec 2026 12:02:00 GMT', 'invalid', 60_000],
  ['31536000', '', 3_600_000],
  ['9'.repeat(400), '', 3_600_000],
] as const)('waits for %s relative to the response Date %s and honors a renewed wait', async (retry, date, delay) => {
  const calls = respond(
    (attempt) =>
      new Response(null, {
        status: 429,
        headers: { 'Retry-After': attempt === 1 ? retry : '5', ...(date ? { Date: date } : {}) },
      }),
  );
  await request(url, preview);
  clock.mockReturnValue(delay - 1);
  expect((await request(url, preview)).status).toBe(429);
  expect(calls()).toBe(1);
  clock.mockReturnValue(delay);
  await request(url, preview);
  await request(url, preview);
  expect(calls()).toBe(2);
});

test.each(['-1', '0', '1.5', 'nonsense', 'Tue, 15 Dec 2026 12:00:00 GMT'])(
  'ignores invalid or elapsed delay %s',
  async (value) => {
    const calls = respond(
      () =>
        new Response(null, {
          status: 429,
          headers: {
            'Retry-After': value,
            Date: 'Wed, 16 Dec 2026 12:00:00 GMT',
          },
        }),
    );
    await request(url, preview);
    await request(url, preview);
    expect(calls()).toBe(2);
  },
);

test.each([
  [429, '{"type":"SERVICE_UNAVAILABLE"}', false],
  [503, '<html>Proxy error</html>', false],
  [503, '{"type":"tag:elsewhere,2026:SERVICE_UNAVAILABLE"}', false],
  [503, '{"code":"SERVICE_UNAVAILABLE"}', false],
  [503, '{"type":"SERVICE_UNAVAILABLE","status":400}', false],
  [503, '{"type":"SERVICE_UNAVAILABLE","status":503}', true],
  [503, '{"type":"tag:chronicle.internal,2026:SERVICE_UNAVAILABLE"}', true],
  [503, '{"type":"SERVICE_UNAVAILABLE"}', true],
] as const)('scopes HTTP %s %s without consuming the body or storing identifiers', async (code, body, server) => {
  const calls = respond((attempt) =>
    attempt === 1 ? new Response(body, { status: code, headers: { 'Retry-After': '120' } }) : new Response(null),
  );
  expect(await (await request(url, preview)).text()).toBe(body);
  expect((await request(url.replace('private-id', 'another-id'), preview)).status).toBe(code);
  expect((await request(url, status)).status).toBe(server ? 503 : 200);
  expect((await request('https://other.test/chronicle', preview)).status).toBe(200);
  expect(calls()).toBe(server ? 2 : 3);
  expect(localStorage.length).toBe(1);
  const key = localStorage.key(0) ?? '';
  expect(key + localStorage.getItem(key)).not.toContain('private-');
});

test('a shorter concurrent response cannot shorten a wait', async () => {
  const calls = respond(
    (attempt) => new Response(null, { status: 429, headers: { 'Retry-After': attempt === 1 ? '60' : '1' } }),
  );
  await Promise.all([request(url, preview), request(url, preview)]);
  clock.mockReturnValue(2000);
  await request(url, preview);
  expect(calls()).toBe(2);
});

test('blocked storage still holds the delay in this page', async () => {
  const calls = respond(() => new Response(null, { status: 429, headers: { 'Retry-After': '5' } }));
  const env = installBrowserEnv();
  const denied = spyOn(env.localStorage, 'setItem').mockImplementation(() => {
    throw new Error('quota');
  });
  try {
    await request(url, preview);
  } finally {
    denied.mockRestore();
    uninstallBrowserEnv();
  }
  await withBlockedStorage(() => request(url, preview));
  expect(calls()).toBe(1);
  clock.mockReturnValue(5000);
  await request(url, preview);
  expect(calls()).toBe(2);
});
