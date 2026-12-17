import { afterAll, beforeEach, expect, mock, test } from 'bun:test';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import type { TudSettings } from '@/components/tud/tud-flow';
import type { TudStudySettings } from '@/components/tud/tud-page-settings';
import { getCurrentLanguage, getCurrentLanguageTag, LanguageProvider } from '@/i18n';
import { storeParticipantSessionContext } from '@/lib/participant-access';

let query: { currentData?: TudStudySettings; isSuccess: boolean; isError: boolean };
let retries = 0;
const configured: TudStudySettings = {
  clockFormat: 24,
  clockFormatLocked: true,
  enableChangesForOhioStateUniversity: true,
  enableChangesForSherbrookeUniversity: true,
  language: 'en',
};
const realFormModule = { ...(await import('@/components/tud/tud-form')) };
const apiModule = { ...(await import('@/state/study-operations-api')) };
const realSettingsQuery = apiModule.studyOperationsApi.useGetTimeUseDiarySettingsQuery;
await mock.module('@/state/study-operations-api', () => ({
  ...apiModule,
  useGetTimeUseDiarySettingsQuery: () => ({
    ...query,
    refetch: () => {
      retries++;
      query = { currentData: configured, isSuccess: true, isError: false };
    },
  }),
}));
const TimeUseDiaryForm = ({ settings, activityDate }: { settings: TudSettings; activityDate: string }) => (
  <output data-testid="instrument">{JSON.stringify({ ...settings, activityDate })}</output>
);
await mock.module('@/components/tud/tud-form', () => ({
  TimeUseDiaryForm,
}));

afterAll(async () => {
  cleanup();
  await mock.module('@/components/tud/tud-form', () => realFormModule);
  await mock.module('@/state/study-operations-api', () => ({
    ...apiModule,
    useGetTimeUseDiarySettingsQuery: realSettingsQuery,
  }));
});

import { TimeUseDiaryPage } from './time-use-diary-page';

const search = '?studyId=s1&participantId=p1&date=2026-10-02';
function route() {
  return (
    <LanguageProvider initialSearch={search}>
      <MemoryRouter initialEntries={[`/time-use-diary${search}`]}>
        <TimeUseDiaryPage />
      </MemoryRouter>
    </LanguageProvider>
  );
}
beforeEach(() => {
  retries = 0;
  query = { isError: true, isSuccess: false };
});
test('a regional study language keeps its request tag while using the base diary table', () => {
  query = { currentData: { ...configured, language: 'es-CL' }, isSuccess: true, isError: false };
  try {
    render(route());
    expect(getCurrentLanguage()).toBe('es');
    expect(getCurrentLanguageTag()).toBe('es-CL');
  } finally {
    cleanup();
    localStorage.removeItem('chronicle.language');
    render(<LanguageProvider initialSearch="?lang=en" />);
  }
});

test('first settings failure blocks OSU/Sherbrooke diary, retry resolves it and refresh retains it', () => {
  const view = render(route());
  expect(screen.queryByTestId('instrument')).toBeNull();
  expect(screen.getByRole('alert')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(retries).toBe(1);
  view.rerender(route());
  expect(screen.getByTestId('instrument').textContent).toContain('"enableOsu":true');
  expect(screen.getByTestId('instrument').textContent).toContain('"enableSherbrooke":true');
  query = { currentData: configured, isError: true, isSuccess: false };
  view.rerender(route());
  expect(screen.getByTestId('instrument').textContent).toContain('"clockFormat":24');
});

test('opening Yesterday from the portal uses the session study day after the repeated hour', () => {
  storeParticipantSessionContext({
    csrfToken: 'fixture',
    expiresAt: '2099-01-01T00:00:00Z',
    formKind: 'PORTAL',
    studyId: 's1',
    participantId: 'p1',
    studyToday: '2027-04-04',
  });
  query = { currentData: configured, isSuccess: true, isError: false };
  try {
    render(
      <MemoryRouter initialEntries={['/time-use-diary?studyId=s1&participantId=p1&day=yesterday']}>
        <TimeUseDiaryPage />
      </MemoryRouter>,
    );
    expect(JSON.parse(screen.getByTestId('instrument').textContent ?? '{}')).toMatchObject({
      activityDate: '2027-04-03',
    });
  } finally {
    cleanup();
    window.sessionStorage.clear();
  }
});

test('opening Yesterday in a study without a zone uses the participant own day, never the UTC day', () => {
  const originalTz = process.env.TZ;
  process.env.TZ = 'America/Chicago';
  // The participant is on April 3 at 21:30 in Chicago; UTC is already on April 4.
  storeParticipantSessionContext({
    csrfToken: 'fixture',
    expiresAt: '2099-01-01T00:00:00Z',
    formKind: 'PORTAL',
    studyId: 's1',
    participantId: 'p1',
    serverTime: '2027-04-04T02:30:00Z',
    studyTimeZone: null,
    studyToday: '2027-04-04',
  });
  query = { currentData: configured, isSuccess: true, isError: false };
  try {
    render(
      <MemoryRouter initialEntries={['/time-use-diary?studyId=s1&participantId=p1&day=yesterday']}>
        <TimeUseDiaryPage />
      </MemoryRouter>,
    );
    expect(JSON.parse(screen.getByTestId('instrument').textContent ?? '{}')).toMatchObject({
      activityDate: '2027-04-02',
    });
  } finally {
    cleanup();
    window.sessionStorage.clear();
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
  }
});
