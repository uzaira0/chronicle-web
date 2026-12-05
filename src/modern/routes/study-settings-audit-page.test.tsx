import { afterEach, expect, mock, test } from 'bun:test';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { LanguageProvider } from '@/i18n';
import type { StudySettingsAuditEntry } from '@/state/study-operations-api';

const entry: StudySettingsAuditEntry = {
  id: 'change-1',
  studyId: 'study-1',
  changedAt: '2026-10-07T10:00:00Z',
  changedBy: 'researcher',
  changeSummary: 'Enabled collection',
  settingKey: 'DataCollection',
  beforeValue: { enabled: false },
  afterValue: { enabled: true },
};
let entries = [entry];
const apiModule = await import('@/state/study-operations-api');
// Spread the real module: mock.module is process-wide, so a partial stub leaks into later files.
const realStudyOperationsApi = await import('@/state/study-operations-api');

await mock.module('@/state/study-operations-api', () => ({
  ...realStudyOperationsApi,
  ...apiModule,
  useGetStudySummaryQuery: () => ({ data: { id: entry.studyId, title: 'Audit study' } }),
  useGetStudySettingsAuditQuery: () => ({ data: entries }),
  useGetStudyCollectionAcknowledgmentsQuery: () => ({ data: [] }),
}));
const ApiKeysPanel = () => null;
await mock.module('@/components/api-keys-panel', () => ({ ApiKeysPanel }));
const { StudySettingsAuditPage } = await import('./study-settings-audit-page');

afterEach(() => {
  cleanup();
  entries = [entry];
});

test('audit details have a named native button with expanded state', () => {
  render(
    <MemoryRouter initialEntries={['/studies/study-1/settings-audit']}>
      <Routes>
        <Route element={<StudySettingsAuditPage />} path="/studies/:studyId/settings-audit" />
      </Routes>
    </MemoryRouter>,
  );
  const toggle = screen.getByRole('button', { name: 'Toggle details for Data collection' });
  expect(toggle.tagName).toBe('BUTTON');
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByText('Before')).toBeNull();
  toggle.focus();
  expect(document.activeElement).toBe(toggle);
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByText(/"enabled": false/)).toBeTruthy();
  expect(screen.getByText(/"enabled": true/)).toBeTruthy();
});

// The server stores its summary in English (audit records keep one language), so the page rebuilds each row's
// summary from the setting and its recorded values, in the language on screen.
test('a Spanish dashboard shows each setting change in Spanish, not the stored English summary', () => {
  entries = [
    {
      ...entry,
      id: 'modules',
      changeSummary:
        "Setting 'DataCollection' updated: enabled 'android_usage_events', 'ios_pedometer', disabled 'android_sleep_segments'",
      beforeValue: {
        version: 3,
        android: { sources: { android_sleep_segments: { enabled: true }, android_usage_events: { enabled: false } } },
        ios: { sources: { ios_pedometer: { enabled: false } } },
      },
      afterValue: {
        version: 3,
        android: { sources: { android_sleep_segments: { enabled: false }, android_usage_events: { enabled: true } } },
        ios: { sources: { ios_pedometer: { enabled: true } } },
      },
    },
    {
      ...entry,
      id: 'first',
      changeSummary: "Setting 'Notifications' was configured for the first time",
      settingKey: 'Notifications',
      beforeValue: null,
      afterValue: { notifyResearchers: true },
    },
    {
      ...entry,
      id: 'updated',
      changeSummary: "Setting 'Withdrawal' was updated",
      settingKey: 'Withdrawal',
      beforeValue: { mode: 'KEEP_PRIOR_DATA' },
      afterValue: { mode: 'ERASE' },
    },
  ];
  render(
    <LanguageProvider initialSearch="?lang=es">
      <MemoryRouter initialEntries={['/studies/study-1/settings-audit']}>
        <Routes>
          <Route element={<StudySettingsAuditPage />} path="/studies/:studyId/settings-audit" />
        </Routes>
      </MemoryRouter>
    </LanguageProvider>,
  );
  const rows = within(screen.getByRole('table', { name: 'Auditoría de configuración' }))
    .getAllByRole('row')
    .slice(1)
    .map((row) => [...row.querySelectorAll('td')].slice(2, 4).map((cell) => cell.textContent));
  expect(rows).toEqual([
    [
      'Recopilación de datos',
      'Fuentes de datos deshabilitadas: Android: Sueño · Fuentes de datos habilitadas: Android: Eventos de uso de aplicaciones; iOS: Podómetro',
    ],
    ['Notificaciones', 'Configurada por primera vez'],
    ['Política de retiro', 'Actualizada'],
  ]);
  cleanup();
  render(<LanguageProvider initialSearch="?lang=en" />);
});
