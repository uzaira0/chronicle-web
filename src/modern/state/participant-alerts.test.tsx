import { afterEach, expect, it } from 'bun:test';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes } from 'react-router';

import { LanguageProvider } from '@/i18n';
import { formatDisplayDateTime } from '@/lib/format';
import { StudyCompliancePage } from '@/routes/study-compliance-page';
import { type ParticipantAlertPage, studyOperationsApi } from '@/state/study-operations-api';
import { routeFetch } from '@/test/http-fixtures';
import { createApiStore } from '@/test/study-operations-store';

const savedFetch = globalThis.fetch;
const path = '/chronicle/api/web/compliance/study/s1/alerts';
const firstSeenAt = '2026-12-04T10:20:00Z';
const lastDataAt = '2026-12-05T09:00:00Z';
const lastContactAt = '2026-12-06T08:00:00Z';
const alert = {
  alertId: '019bfaba-debb-763b-be85-33f6af43c43b',
  kind: 'NO_DATA',
  source: 'android_sensor_accelerometer',
  firstSeenAt,
  lastSeenAt: firstSeenAt,
  lastDataAt: null,
};

let store: ReturnType<typeof createApiStore>;

afterEach(() => {
  cleanup();
  store.dispatch(studyOperationsApi.util.resetApiState());
  globalThis.fetch = savedFetch;
});

function show(write: boolean, failure = 0, alerts: ParticipantAlertPage['participants'][number]['alerts'] = [alert]) {
  store = createApiStore();
  let acknowledged = false;
  let cleared = false;
  const actions: string[] = [];
  globalThis.fetch = routeFetch({
    'GET /chronicle/api/web/study/s1': () =>
      Response.json({
        id: 's1',
        title: 'Study One',
        settings: {
          Notifications: {
            gapFactor: 4,
            lowVolumePercent: 55,
            clockSkewSeconds: 180,
            noDataUploaded: { days: 2, months: 0, years: 0 },
          },
        },
      }),
    'POST /chronicle/api/web/authorizations': () => Response.json([{ permissions: { READ: true, WRITE: write } }]),
    [`GET ${path}`]: (request) => {
      if (failure === 503) return Response.json({}, { status: failure });
      const params = new URL(request.url).searchParams;
      if (params.get('offset') === params.get('limit')) {
        return Response.json({ participants: [{ participantId: 'other', alerts: [] }] });
      }
      return Response.json({
        participants: [
          {
            participantId: 'constructor',
            lastDataAt,
            lastContactAt,
            alerts: cleared
              ? []
              : alerts.map((item) => ({ ...item, acknowledgedAt: acknowledged ? lastContactAt : null })),
          },
        ],
        nextOffset: Number(params.get('limit')),
      });
    },
    'GET /chronicle/api/web/compliance/study/s1/upload-refusals': () =>
      Response.json({
        serverRelease: '2026.12.6',
        serverUpdateDevices: 0,
        requiredServerRelease: null,
        refusedDevices: 0,
        refusedUploads: '0',
        refusedSince: null,
        entries: [],
      }),
    [`POST ${path}/${alert.alertId}/acknowledge`]: () => {
      actions.push('acknowledge');
      if (failure) return Response.json({}, { status: failure });
      acknowledged = true;
      return Response.json({});
    },
    [`POST ${path}/${alert.alertId}/clear`]: () => {
      actions.push('clear');
      cleared = true;
      return Response.json({});
    },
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
  return actions;
}

it('names the device, app build, releases and error id of uploads the server refused', async () => {
  const phone = '0d6c1f0e-5d2b-4c8e-9a51-1d7f3a2b4c6d';
  show(false, 0, [
    {
      ...alert,
      alertId: '019bfaba-debb-763b-be85-33f6af43c43c',
      kind: 'SERVER_UPDATE_REQUIRED',
      source: null,
      details: [
        {
          device: phone,
          appBuild: 'android/107',
          minServerRelease: '2026.12.19',
          serverRelease: '2026.12.6',
          first: firstSeenAt,
          last: lastContactAt,
          occurrenceCount: '14',
        },
      ],
    },
    {
      ...alert,
      alertId: '019bfaba-debb-763b-be85-33f6af43c43d',
      kind: 'UPLOAD_REQUEST_REFUSED',
      source: null,
      details: [
        {
          device: phone,
          route: 'android',
          code: 'BODY_UNREADABLE',
          appBuild: 'android/106',
          errorId: 'ERR-1',
          first: firstSeenAt,
          last: lastContactAt,
          occurrenceCount: '37',
        },
      ],
    },
  ]);
  const row = within(await screen.findByRole('row', { name: /constructor/ }));
  expect(row.getByText('Needs Server Update')).toBeTruthy();
  expect(row.getByText('Uploads Refused by Server')).toBeTruthy();
  expect(row.getByText(`Device ${phone} · App Build android/107`)).toBeTruthy();
  expect(row.getByText('Needs server release 2026.12.19 · this server is 2026.12.6')).toBeTruthy();
  expect(row.getByText(`Device ${phone} · App Build android/106`)).toBeTruthy();
  expect(row.getByText('Upload android · BODY_UNREADABLE · error ID ERR-1')).toBeTruthy();
  const times = (count: string) =>
    `First ${formatDisplayDateTime(firstSeenAt)} · latest ${formatDisplayDateTime(lastContactAt)} · requests ${count}`;
  expect(row.getByText(times('14'))).toBeTruthy();
  expect(row.getByText(times('37'))).toBeTruthy();
  // A refusal's first and latest times are not a gap in collection.
  expect(row.queryByText(/Uncovered interval/)).toBeNull();
});

it('shows separate data and contact times and refreshes after each authorized change', async () => {
  const actions = show(true);
  const row = within(await screen.findByRole('row', { name: /constructor/ }));
  expect(await screen.findByText(/4 scheduled intervals/)).toBeTruthy();
  expect(screen.getByText(/55%/)).toBeTruthy();
  expect(screen.getByText(/180 seconds/)).toBeTruthy();
  expect(row.getByText(formatDisplayDateTime(lastDataAt))).toBeTruthy();
  expect(row.getByText(formatDisplayDateTime(lastContactAt))).toBeTruthy();
  expect(row.getByText(/Accelerometer/, { selector: '.font-medium' })).toBeTruthy();
  expect(row.getByText('No Data Received')).toBeTruthy();
  fireEvent.click(await screen.findByRole('button', { name: /Acknowledge/ }));
  await screen.findByText(/Acknowledged/);
  expect(screen.queryByRole('button', { name: /Acknowledge/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Clear/ }));
  await screen.findByText('No Open Alerts');
  expect(actions).toEqual(['acknowledge', 'clear']);
  expect(screen.queryByText(/Accelerometer/)).toBeNull();
});

it('keeps read-only rows reachable without offering writes', async () => {
  const actions = show(false);
  await screen.findByText('constructor');
  await waitFor(() =>
    expect(studyOperationsApi.endpoints.getStudyApiKeyScopes.select('s1')(store.getState()).isSuccess).toBe(true),
  );
  expect(screen.queryByRole('button', { name: /Acknowledge|Clear/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Next/ }));
  await screen.findByText('other');
  expect(screen.queryByText('constructor')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Previous/ }));
  await screen.findByText('constructor');
  expect(actions).toEqual([]);
});

it('shows a refused write and keeps the alert open', async () => {
  show(true, 403);
  fireEvent.click(await screen.findByRole('button', { name: /Acknowledge/ }));
  await screen.findByRole('alert');
  expect(screen.getByRole('button', { name: /Acknowledge.*Accelerometer/ })).toBeTruthy();
  expect(screen.queryByText(/Acknowledged/)).toBeNull();
});

it('does not turn unavailable alerts into a clean legacy report', async () => {
  show(false, 503);
  await screen.findByText('Failed to Load Compliance Data');
  expect(screen.queryByText('No Open Alerts')).toBeNull();
});

it.each([12345, '12345', '../other', '019bfaba-debb-463b-be85-33f6af43c43b'])(
  'rejects a non-v7 alert ID %s before it can be used for a write',
  async (alertId) => {
    store = createApiStore();
    globalThis.fetch = routeFetch({
      [`GET ${path}`]: () =>
        Response.json({
          participants: [{ participantId: 'p1', alerts: [{ ...alert, alertId }] }],
        }),
    });
    const result = await store.dispatch(
      studyOperationsApi.endpoints.getParticipantAlerts.initiate(
        { studyId: 's1', limit: 50, offset: 0 },
        { subscribe: false },
      ),
    );
    expect(result.isError).toBe(true);
  },
);

it('distinguishes each measurement, loss reason and uncertain usage interval', async () => {
  const day = '2026-12-04';
  show(false, 0, [
    { ...alert, kind: 'LOW_VOLUME', lastDataAt, details: [{ day, observed: '2', threshold: '5.50000' }] },
    {
      ...alert,
      alertId: '019bfaba-debb-763b-be85-33f6af43c43c',
      kind: 'PHONE_LOSSES',
      details: [
        { day, reason: 'dropped', total: '7' },
        { day, reason: 'deleted', total: '1' },
      ],
    },
    {
      ...alert,
      alertId: '019bfaba-debb-763b-be85-33f6af43c43d',
      kind: 'USAGE_HISTORY_EXPIRED',
      source: 'android_usage_events',
      details: [{ first: firstSeenAt, last: lastDataAt, occurrenceCount: '1' }],
    },
    {
      ...alert,
      alertId: '019bfaba-debb-763b-be85-33f6af43c43e',
      kind: 'GAP',
      details: [{ day, observed: '719', threshold: '180' }],
    },
  ]);
  const row = within(await screen.findByRole('row', { name: /constructor/ }));
  expect(row.getByText(/2 bursts · threshold 5\.5$/)).toBeTruthy();
  expect(row.getByText(/719 seconds · threshold 180/)).toBeTruthy();
  expect(row.getByText(/Dropped · 7/)).toBeTruthy();
  expect(row.getByText(/Deleted · 1/)).toBeTruthy();
  expect(row.getByText('Usage Coverage Unknown')).toBeTruthy();
  expect(row.getByText('Reports · 1')).toBeTruthy();
  expect(
    row.getByText(`Uncovered Interval · ${formatDisplayDateTime(firstSeenAt)} – ${formatDisplayDateTime(lastDataAt)}`),
  ).toBeTruthy();
  expect(row.getAllByText(/Last Data from This Source/).map((element) => element.textContent)).toEqual([
    `Last Data from This Source · ${formatDisplayDateTime(lastDataAt)}`,
  ]);
});

it('shows the no-data window separately from first alert detection', async () => {
  show(false, 0, [{ ...alert, details: [{ since: '2026-12-01T10:20:00Z', windowSeconds: '172800' }] }]);
  await screen.findByText('Window · 172800 seconds');
  expect(screen.getByText(`Waiting Since ${formatDisplayDateTime('2026-12-01T10:20:00Z')}`)).toBeTruthy();
  expect(screen.queryByText(/Last Data from This Source/)).toBeNull();
});
