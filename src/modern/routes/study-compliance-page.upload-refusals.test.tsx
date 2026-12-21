import { afterEach, expect, it } from 'bun:test';
import { cleanup, render, screen, within } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes } from 'react-router';

import { LanguageProvider } from '@/i18n';
import { StudyCompliancePage } from '@/routes/study-compliance-page';
import { studyOperationsApi } from '@/state/study-operations-api';
import { routeFetch } from '@/test/http-fixtures';
import { createApiStore } from '@/test/study-operations-store';

const savedFetch = globalThis.fetch;
let store: ReturnType<typeof createApiStore>;

afterEach(() => {
  cleanup();
  store.dispatch(studyOperationsApi.util.resetApiState());
  globalThis.fetch = savedFetch;
});

const waiting = (index: number) => ({
  participantId: `participant-${index}`,
  deviceId: `0d6c1f0e-5d2b-4c8e-9a51-1d7f3a2b4c${index.toString().padStart(2, '0')}`,
  kind: 'SERVER_UPDATE_REQUIRED',
  appBuild: 'android/107',
  minServerRelease: '2026.12.19',
  uploads: '3',
  firstRefusedAt: '2026-12-07T04:05:00Z',
  lastRefusedAt: '2026-12-18T15:04:00Z',
});

it('on the Compliance page the refused-upload notice points below instead of linking to the page it is on', async () => {
  store = createApiStore();
  globalThis.fetch = routeFetch({
    'GET /chronicle/api/web/study/s1': () => Response.json({ id: 's1', title: 'Study One', settings: {} }),
    'POST /chronicle/api/web/authorizations': () => Response.json([{ permissions: { READ: true, WRITE: false } }]),
    'GET /chronicle/api/web/compliance/study/s1/alerts': () => Response.json({ participants: [] }),
    'GET /chronicle/api/web/compliance/study/s1/upload-refusals': () =>
      Response.json({
        serverRelease: '2026.12.6',
        serverUpdateDevices: 40,
        requiredServerRelease: '2026.12.19',
        refusedDevices: 0,
        refusedUploads: '0',
        refusedSince: null,
        entries: Array.from({ length: 40 }, (_, index) => waiting(index)),
      }),
  });
  render(
    <Provider store={store}>
      <LanguageProvider initialSearch="">
        <MemoryRouter initialEntries={['/studies/s1/compliance']}>
          <Routes>
            <Route element={<StudyCompliancePage />} path="/studies/:studyId/compliance" />
          </Routes>
        </MemoryRouter>
      </LanguageProvider>
    </Provider>,
  );

  const notice = await screen.findByRole('alert', {
    name: '40 devices run a Chronicle app that needs server release 2026.12.19 or newer',
  });
  expect(within(notice).queryByRole('link', { name: 'Open Compliance' })).toBeNull();
  expect(within(notice).getByText('More devices are listed under each participant below.')).toBeTruthy();
  expect(within(notice).queryByText(/on the Compliance page/)).toBeNull();
});
