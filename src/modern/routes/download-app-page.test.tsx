import { afterEach, expect, mock, test } from 'bun:test';
import { render, screen } from '@testing-library/react';
import { ModernApp } from '@/app/modern-app';
import { LanguageProvider } from '@/i18n';

const originalFetch = globalThis.fetch;
const originalUrl = window.location.href;
const apk = '/download-app/chronicle.apk';
const headers = {
  'Content-Length': '19100000',
  'Content-Type': 'application/vnd.android.package-archive',
  'X-Chronicle-Android-Build': '104',
  'X-Chronicle-SHA256': 'a'.repeat(64),
  'X-Chronicle-Version': '2026.12.12-internal.open.1',
};

afterEach(() => {
  globalThis.fetch = originalFetch;
  window.location.href = originalUrl;
  Reflect.deleteProperty(window, '__CHRONICLE_RUNTIME_CONFIG__');
  // Code outside React reads the last provider's language, even after unmount.
  render(<LanguageProvider initialSearch="?lang=en">{null}</LanguageProvider>).unmount();
});

test('public Android download uses only a fixed same-origin path and the public QR address', async () => {
  window.location.href = 'https://internal.example.org/chronicle/download-app?studyId=s#accessCode=private';
  Reflect.set(window, '__CHRONICLE_RUNTIME_CONFIG__', { serverUrl: 'https://public.example.org' });
  globalThis.fetch = mock(() => Promise.resolve(new Response(null, { headers }))) as unknown as typeof fetch;
  render(<ModernApp />);
  const download = await screen.findByRole('link', { name: 'Download APK' });
  expect(screen.getByText(/Chrome may warn.*chronicle\.apk.*study team/)).toBeDefined();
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
  expect(screen.getByText('Build Number: 104')).toBeDefined();
  expect(screen.getByText('https://public.example.org/download-app')).toBeDefined();
  expect(document.body.innerHTML).not.toContain('accessCode');
});

test.each([undefined, 'abc', '0'])(
  'a server that reports no usable build number still offers the file and shows no build line',
  async (build) => {
    window.location.href = 'https://public.example.org/download-app';
    const { 'X-Chronicle-Android-Build': _omitted, ...withoutBuild } = headers;
    const reported = build === undefined ? withoutBuild : { ...withoutBuild, 'X-Chronicle-Android-Build': build };
    globalThis.fetch = mock(() =>
      Promise.resolve(new Response(null, { headers: reported })),
    ) as unknown as typeof fetch;
    render(<ModernApp />);
    await screen.findByRole('link', { name: 'Download APK' });
    expect(screen.getByText('a'.repeat(64))).toBeDefined();
    expect(screen.queryByText(/Build Number/)).toBeNull();
  },
);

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
  expect(screen.queryByText(/Chrome may warn/)).toBeNull();
  expect(screen.getByRole('link', { name: 'Google Play (Enrolled Testers Only)' }).getAttribute('href')).toBe(
    'https://play.google.com/store/apps/details?id=com.bcm.chronicle',
  );
});

test('the Spanish download page explains the Chrome warning before the download link', async () => {
  window.location.href = 'https://public.example.org/download-app?lang=es';
  globalThis.fetch = mock(() => Promise.resolve(new Response(null, { headers }))) as unknown as typeof fetch;
  render(<ModernApp />);
  const download = await screen.findByRole('link', { name: 'Descargar APK' });
  const warning = screen.getByText(/Chrome.*chronicle\.apk.*equipo del estudio/);
  expect(warning.compareDocumentPosition(download) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});
