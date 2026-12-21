import { afterEach, expect, test } from 'bun:test';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes } from 'react-router';
import { LanguageProvider } from '@/i18n';
import { formatDisplayDateTime } from '@/lib/format';
import { routeFetch } from '@/test/http-fixtures';
import { createApiStore } from '@/test/study-operations-store';
import { StudyDetailsPage } from './study-details-page';

const originalFetch = globalThis.fetch;
const STUDY_ID = 'refusal-study';
const STUDY_PATH = `/chronicle/api/web/study/${STUDY_ID}`;
const WAITING_PHONE = '0d6c1f0e-5d2b-4c8e-9a51-1d7f3a2b4c6d';
const UNREAD_PHONE = '51e2a7b4-8c3d-4f1e-b2a6-9e0d1c2b3a4f';
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });

const waiting = (overrides: Record<string, unknown> = {}) => ({
  participantId: 'participant-waiting',
  deviceId: WAITING_PHONE,
  kind: 'SERVER_UPDATE_REQUIRED',
  appBuild: 'android/107',
  minServerRelease: '2026.12.19',
  uploads: '14',
  firstRefusedAt: '2026-12-01T09:00:00Z',
  lastRefusedAt: '2026-12-18T15:04:00Z',
  ...overrides,
});

const unread = (overrides: Record<string, unknown> = {}) => ({
  participantId: 'participant-unread',
  deviceId: UNREAD_PHONE,
  kind: 'UPLOAD_REQUEST_REFUSED',
  route: 'android',
  code: 'BODY_UNREADABLE',
  appBuild: 'android/106',
  errorId: 'ERR-4f6f1c9e-7a35-4d0b-9a44-0c1d2e3f4a5b',
  uploads: '37',
  firstRefusedAt: '2026-12-02T08:15:00Z',
  lastRefusedAt: '2026-12-18T11:30:00Z',
  ...overrides,
});

const summary = (overrides: Record<string, unknown> = {}) => ({
  serverRelease: '2026.12.6',
  serverUpdateDevices: 0,
  requiredServerRelease: null,
  refusedDevices: 0,
  refusedUploads: '0',
  refusedSince: null,
  entries: [],
  ...overrides,
});

/** Renders the study dashboard and resolves once the refused uploads have been read. */
async function renderDashboard(refusals: unknown, language?: string) {
  let answered: () => void = () => undefined;
  const read = new Promise<void>((resolveRead) => {
    answered = resolveRead;
  });
  window.location.href = language ? `http://localhost/?lang=${language}` : 'http://localhost/';
  globalThis.fetch = routeFetch({
    [`GET ${STUDY_PATH}`]: () => json({ id: STUDY_ID, title: 'Pilot', modules: {} }),
    [`GET ${STUDY_PATH}/participants`]: () => json([]),
    [`GET ${STUDY_PATH}/settings/type/DataCollection`]: () => json({ modules: {} }),
    [`GET /chronicle/api/web/limits/study/${STUDY_ID}`]: () => json({ studyDuration: null, studyEnds: null }),
    [`GET ${STUDY_PATH}/participants/android/diagnostics/quarantined`]: () => json({ entries: [], deviceCount: 0 }),
    [`GET /chronicle/api/web/compliance/study/${STUDY_ID}/upload-refusals`]: () => {
      answered();
      return json(refusals);
    },
  });
  const page = (
    <Provider store={createApiStore()}>
      <MemoryRouter initialEntries={[`/studies/${STUDY_ID}`]}>
        <Routes>
          <Route element={<StudyDetailsPage />} path="/studies/:studyId" />
        </Routes>
      </MemoryRouter>
    </Provider>
  );
  const view = render(language ? <LanguageProvider>{page}</LanguageProvider> : page);
  await act(() => read);
  return view;
}

afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
  window.location.href = 'http://localhost/';
});

test('a study with no refused uploads shows no notice', async () => {
  await renderDashboard(summary());
  await screen.findByText('Total Participants');
  expect(screen.queryByRole('alert')).toBeNull();
});

test('devices whose app needs a newer server are named with both releases and the update command', async () => {
  await renderDashboard(
    summary({
      serverUpdateDevices: 2,
      requiredServerRelease: '2026.12.19',
      entries: [waiting(), waiting({ participantId: 'participant-second', deviceId: UNREAD_PHONE })],
    }),
  );
  const alert = await screen.findByRole('alert', {
    name: '2 devices run a Chronicle app that needs server release 2026.12.19 or newer',
  });
  expect(alert.textContent).toContain(
    'This server is 2026.12.6. Their data stays on the devices and uploads after this server is updated.',
  );
  expect(alert.textContent).toContain("To update, the server's administrator runs this in the Chronicle folder");
  expect(within(alert).getByText('./chronicle update').tagName).toBe('CODE');
  expect(within(alert).getAllByRole('listitem')[0]?.textContent).toBe(
    'App build android/107 needs server release 2026.12.19' +
      `Participant participant-waiting · device ${WAITING_PHONE} · latest ${formatDisplayDateTime('2026-12-18T15:04:00Z')}`,
  );
  expect(within(alert).getByRole('link', { name: 'Open Compliance' }).getAttribute('href')).toBe(
    `/studies/${STUDY_ID}/compliance`,
  );
  expect(screen.getAllByRole('alert')).toHaveLength(1);
});

test('one waiting device reads in the singular', async () => {
  await renderDashboard(summary({ serverUpdateDevices: 1, requiredServerRelease: '2026.12.19', entries: [waiting()] }));
  await screen.findByRole('alert', {
    name: '1 device runs a Chronicle app that needs server release 2026.12.19 or newer',
  });
});

test('uploads the server could not read are counted with their device, app build and error id', async () => {
  await renderDashboard(
    summary({
      refusedDevices: 2,
      refusedUploads: '38',
      refusedSince: '2026-12-02T08:15:00Z',
      entries: [
        unread(),
        unread({
          participantId: 'participant-other',
          deviceId: WAITING_PHONE,
          route: 'ios/screen-time',
          code: 'VALIDATION_FAILED',
          appBuild: null,
          errorId: null,
          uploads: '1',
        }),
      ],
    }),
  );
  const alert = await screen.findByRole('alert', {
    name: `This server could not read 38 uploads from 2 devices since ${formatDisplayDateTime('2026-12-02T08:15:00Z')}`,
  });
  expect(alert.textContent).toContain('These uploads are not in the study data.');
  expect(
    within(alert)
      .getAllByRole('listitem')
      .map((item) => item.textContent),
  ).toEqual([
    'Upload Could Not Be Read · android · 37 uploads' +
      'App build android/106 · error ID ERR-4f6f1c9e-7a35-4d0b-9a44-0c1d2e3f4a5b' +
      `Participant participant-unread · device ${UNREAD_PHONE} · latest ${formatDisplayDateTime('2026-12-18T11:30:00Z')}`,
    'VALIDATION_FAILED · ios/screen-time · 1 upload' +
      'App build unknown · error ID unknown' +
      `Participant participant-other · device ${WAITING_PHONE} · latest ${formatDisplayDateTime('2026-12-18T11:30:00Z')}`,
  ]);
  expect(alert.textContent).not.toContain('./chronicle update');
});

test('both cases show as two notices, five entries each, and say where the rest are', async () => {
  const phones = Array.from({ length: 7 }, (_, index) => `00000000-0000-4000-8000-00000000000${index}`);
  await renderDashboard(
    summary({
      serverUpdateDevices: 7,
      requiredServerRelease: '2026.12.19',
      refusedDevices: 1,
      refusedUploads: '1',
      refusedSince: '2026-12-02T08:15:00Z',
      entries: [
        ...phones.map((deviceId, index) => waiting({ deviceId, participantId: `participant-${index}` })),
        unread({ uploads: '1' }),
      ],
    }),
  );
  const update = await screen.findByRole('alert', {
    name: '7 devices run a Chronicle app that needs server release 2026.12.19 or newer',
  });
  expect(within(update).getAllByRole('listitem')).toHaveLength(5);
  expect(update.textContent).toContain('More devices are listed under each participant on the Compliance page.');
  const refused = screen.getByRole('alert', {
    name: `This server could not read 1 upload from 1 device since ${formatDisplayDateTime('2026-12-02T08:15:00Z')}`,
  });
  expect(within(refused).getAllByRole('listitem')).toHaveLength(1);
  expect(refused.textContent).not.toContain('More devices');
});

test('the Spanish notice keeps every value in place', async () => {
  await renderDashboard(
    summary({
      serverUpdateDevices: 1,
      requiredServerRelease: '2026.12.19',
      refusedDevices: 1,
      refusedUploads: '37',
      refusedSince: '2026-12-02T08:15:00Z',
      entries: [waiting(), unread()],
    }),
    'es',
  );
  const update = await screen.findByRole('alert', {
    name: '1 dispositivo usa una aplicación Chronicle que necesita la versión 2026.12.19 del servidor o una posterior',
  });
  expect(update.textContent).toContain('Este servidor es la versión 2026.12.6.');
  expect(update.textContent).toContain('./chronicle update');
  expect(update.textContent).toContain(`dispositivo ${WAITING_PHONE}`);
  const refused = screen.getByRole('alert', {
    name: `Este servidor no pudo leer 37 envíos de 1 dispositivo desde ${formatDisplayDateTime('2026-12-02T08:15:00Z')}`,
  });
  expect(refused.textContent).toContain('No se pudo leer el envío · android · 37 envíos');
  expect(refused.textContent).toContain(
    'Compilación de la aplicación android/106 · ID de error ERR-4f6f1c9e-7a35-4d0b-9a44-0c1d2e3f4a5b',
  );
});
