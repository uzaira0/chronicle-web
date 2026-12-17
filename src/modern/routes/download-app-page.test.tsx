import { afterEach, expect, mock, test } from 'bun:test';
import { render, screen } from '@testing-library/react';
import { ModernApp } from '@/app/modern-app';

const originalFetch = globalThis.fetch;
const originalUrl = window.location.href;
const apk = '/download-app/chronicle.apk';
const headers = {
  'Content-Length': '19100000',
  'Content-Type': 'application/vnd.android.package-archive',
  'X-Chronicle-SHA256': 'a'.repeat(64),
  'X-Chronicle-Version': '2026.12.12-internal.open.1',
};

afterEach(() => {
  globalThis.fetch = originalFetch;
  window.location.href = originalUrl;
  Reflect.deleteProperty(window, '__CHRONICLE_RUNTIME_CONFIG__');
});

test('public Android download uses only a fixed same-origin path and the public QR address', async () => {
  window.location.href = 'https://internal.example.org/chronicle/download-app?studyId=s#accessCode=private';
  Reflect.set(window, '__CHRONICLE_RUNTIME_CONFIG__', { serverUrl: 'https://public.example.org' });
  globalThis.fetch = mock(() => Promise.resolve(new Response(null, { headers }))) as unknown as typeof fetch;
  render(<ModernApp />);
  const download = await screen.findByRole('link', { name: 'Download APK' });
  expect(download.getAttribute('href')).toBe(apk);
  expect(globalThis.fetch).toHaveBeenCalledWith(
    apk,
    expect.objectContaining({
      method: 'HEAD',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    }),
  );
  expect(screen.getByText('a'.repeat(64))).toBeDefined();
  expect(screen.getByText('https://public.example.org/download-app')).toBeDefined();
  expect(document.body.innerHTML).not.toContain('accessCode');
});

test.each([
  new Response(null, { status: 404 }),
  new Response(null, { headers: { ...headers, 'Content-Type': 'text/html' } }),
  new Response(null, { headers: { ...headers, 'X-Chronicle-SHA256': 'invalid' } }),
])('unavailable or invalid file directs participants to the study team', async (response) => {
  window.location.href = 'https://public.example.org/download-app';
  globalThis.fetch = mock(() => Promise.resolve(response)) as unknown as typeof fetch;
  render(<ModernApp />);
  await screen.findByText(/Direct download is unavailable.*Contact your study team/);
  expect(screen.queryByRole('link', { name: 'Download APK' })).toBeNull();
  expect(screen.getByRole('link', { name: 'Google Play (enrolled testers only)' }).getAttribute('href')).toBe(
    'https://play.google.com/store/apps/details?id=com.bcm.chronicle',
  );
});
