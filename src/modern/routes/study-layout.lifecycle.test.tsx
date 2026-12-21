import { afterEach, describe, expect, setSystemTime, test } from 'bun:test';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes } from 'react-router';
import { STUDY_LIFECYCLE_STATUSES } from '@/generated/chronicle-contracts';
import { buildStudyParticipantPolicy } from '@/lib/participant-policy';
import { STUDY_SAVE_STEPS } from '@/lib/study-save';
import { type StudyLifecycleStatus, studyOperationsApi } from '@/state/study-operations-api';
import { routeFetch } from '@/test/http-fixtures';
import { VALID_PARTICIPANT_POLICY } from '@/test/participant-policy';
import { createApiStore } from '@/test/study-operations-store';
import { StudyLayout } from './study-layout';
import {
  getAuthoritativeStudyLifecycleStatus,
  getStudyLifecycleActionVisibility,
  StudyLifecycleActions,
  getStudyLifecycleActionVisibility as visibilityFor,
} from './study-layout/lifecycle-actions';

const savedFetch = globalThis.fetch;

afterEach(() => {
  setSystemTime();
  cleanup();
  Object.defineProperty(globalThis, 'fetch', {
    configurable: true,
    value: savedFetch,
    writable: true,
  });
});

const hiddenActions = {
  showActions: false,
  showArchive: false,
  showDelete: false,
  showEdit: false,
  showRestore: false,
};

test.each([false, true])(
  'a dirty module draft survives reconnect (summary failure: %s) and saves only after authority returns',
  async (failSummary) => {
    window.location.href = 'http://localhost/';
    const studyId = 'reconnect';
    const studyPath = `/chronicle/api/web/study/${studyId}`;
    const lifecycle = Promise.withResolvers<Response>();
    let reconnecting = false;
    let summaryUnavailable = false;
    const writes: { setting: string; body: Record<string, unknown> }[] = [];
    const snapshot = (body: unknown) => Response.json(body, { headers: { etag: '"one"' } });
    globalThis.fetch = routeFetch({
      [`GET ${studyPath}/lifecycle`]: () => (reconnecting ? lifecycle.promise : Response.json('ACTIVE')),
      [`GET ${studyPath}`]: () => {
        if (summaryUnavailable) throw new TypeError('Network interrupted');
        return snapshot({
          id: studyId,
          title: 'Pilot study',
          contact: 'study-team@example.org',
          modules: { CHRONICLE_DATA_COLLECTION: {} },
          settings: {
            DataCollection: {
              version: 3,
              android: {
                sources: {
                  android_usage_events: { enabled: true, required: true },
                  android_usage_events_activity_class: { enabled: true, required: false },
                },
              },
              ios: { sources: {} },
            },
          },
        });
      },
      [`GET /chronicle/api/web/limits/study/${studyId}`]: () => snapshot(null),
      [`GET ${studyPath}/settings/locks`]: () => snapshot([]),
      [`GET ${studyPath}/settings`]: () =>
        snapshot({ ParticipantPolicy: buildStudyParticipantPolicy(VALID_PARTICIPANT_POLICY) }),
      [`PATCH ${studyPath}`]: () => snapshot({}),
      ...Object.fromEntries(
        STUDY_SAVE_STEPS.filter((step) => !['details', 'limits'].includes(step)).map((setting) => [
          `PATCH ${studyPath}/settings/type/${setting}`,
          async (request: Request) => {
            writes.push({ setting, body: (await request.json()) as Record<string, unknown> });
            return snapshot({});
          },
        ]),
      ),
    });
    const store = createApiStore();
    render(
      <Provider store={store}>
        <MemoryRouter initialEntries={[`/studies/${studyId}`]}>
          <Routes>
            <Route element={<StudyLayout />} path="/studies/:studyId" />
          </Routes>
        </MemoryRouter>
      </Provider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Study' }));
    const dialog = await screen.findByRole('dialog');
    let module = await within(dialog).findByRole('group', { name: 'In-App Sections (Android) Collection Mode' });
    fireEvent.click(within(module).getByRole('radio', { name: 'Required' }));
    let save = within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Save Changes' });
    await waitFor(() => expect(save.disabled).toBe(false));
    reconnecting = true;
    summaryUnavailable = failSummary;
    await act(() => store.dispatch(studyOperationsApi.internalActions.onOnline()));
    await waitFor(() =>
      expect(studyOperationsApi.endpoints.getStudyLifecycleStatus.select(studyId)(store.getState()).isLoading).toBe(
        true,
      ),
    );
    if (failSummary)
      await waitFor(() =>
        expect(studyOperationsApi.endpoints.getStudySummary.select(studyId)(store.getState()).isError).toBe(true),
      );
    expect(screen.getByRole('dialog')).toBe(dialog);
    if (failSummary) {
      summaryUnavailable = false;
      await act(async () => {
        const refetch = store.dispatch(
          studyOperationsApi.endpoints.getStudySummary.initiate(studyId, { forceRefetch: true }),
        );
        await refetch;
        refetch.unsubscribe();
      });
      module = await within(dialog).findByRole('group', { name: 'In-App Sections (Android) Collection Mode' });
      save = within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Save Changes' });
    }
    expect(save.disabled).toBe(true);
    fireEvent.submit(save.closest('form') as HTMLFormElement);
    expect(writes).toHaveLength(0);
    await act(() => {
      lifecycle.resolve(Response.json('ACTIVE'));
      return lifecycle.promise;
    });
    await waitFor(() => expect(save.disabled).toBe(false));
    expect(within(module).getByRole<HTMLInputElement>('radio', { name: 'Required' }).checked).toBe(true);
    fireEvent.click(save);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const dataCollection = writes.find(({ setting }) => setting === 'DataCollection');
    if (!dataCollection) throw new Error('Save did not include the DataCollection settings');
    expect(
      (dataCollection.body.android as { sources: Record<string, unknown> }).sources.android_usage_events_activity_class,
    ).toMatchObject({
      enabled: true,
      required: true,
    });
    store.dispatch(studyOperationsApi.util.resetApiState());
  },
);

function renderLimitedStudy(loadParticipants: () => Response, failDevices = false) {
  window.location.href = 'http://localhost/';
  globalThis.fetch = routeFetch({
    'GET /chronicle/api/web/limits/study/limited': () =>
      Response.json({ participantLimit: 3, studyDataExpires: '2020-01-01T00:00:00Z' }),
    'GET /chronicle/api/web/study/limited/lifecycle': () => Response.json('ACTIVE'),
    'GET /chronicle/api/web/study/limited': () => Response.json({ id: 'limited', title: 'Limited study', modules: {} }),
    'GET /chronicle/api/web/compliance/counts': () => Response.json({ limited: 3 }),
    'GET /chronicle/api/web/study/limited/participants': loadParticipants,
    'GET /chronicle/api/web/study/limited/export/availability': () =>
      Response.json({ dataTypes: ['AndroidAppUsage'], timeUseDiary: false }),
    'GET /chronicle/api/web/study/limited/devices': (request) =>
      failDevices
        ? Response.json({}, { status: 400 })
        : new URL(request.url).searchParams.get('offset') === '0'
          ? Response.json({ active: [{}], paused: [{}] }, { headers: { 'X-Next-Offset': '2' } })
          : Response.json({ active: [{}], completed: [{}], withdrawn: [{}] }),
  });
  const store = createApiStore();
  render(
    <Provider store={store}>
      <MemoryRouter initialEntries={['/studies/limited']}>
        <Routes>
          <Route element={<StudyLayout />} path="/studies/:studyId">
            <Route path="compliance" element={<p>Report</p>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </Provider>,
  );
  return store;
}

test('counts device holders including paused and completed participants once toward the enrollment limit', async () => {
  const store = renderLimitedStudy(() =>
    Response.json([
      { participantId: 'active', participationStatus: 'ENROLLED' },
      { participantId: 'paused', participationStatus: 'PAUSED' },
      { participantId: 'completed', participationStatus: 'COLLECTION_COMPLETED' },
      { participantId: 'withdrawn', participationStatus: 'NOT_ENROLLED' },
      { participantId: 'no-device', participationStatus: 'ENROLLED' },
    ]),
  );
  expect(await screen.findByText('3 of 3 places filled')).toBeTruthy();
  expect(document.querySelector('[data-participant-limit-reached]')).toBeTruthy();
  store.dispatch(studyOperationsApi.util.resetApiState());
});

test.each([false, true])(
  'shows unavailable capacity when the participant or device request fails (devices: %s)',
  async (failDevices) => {
    const store = renderLimitedStudy(
      () => (failDevices ? Response.json([]) : Response.json({}, { status: 400 })),
      failDevices,
    );
    await screen.findByText('Unable to load participant data for this study.');
    expect(screen.queryByText('0 of 3 places filled')).toBeNull();
    store.dispatch(studyOperationsApi.util.resetApiState());
  },
);

test('opening Compliance by its tab clears the rising count on the study header', async () => {
  localStorage.setItem('chronicle.compliance-seen.limited', '1');
  const store = renderLimitedStudy(() => Response.json([]));
  expect(await screen.findByRole('button', { name: 'Dismiss' })).toBeTruthy();
  fireEvent.click(screen.getByRole('link', { name: 'Compliance' }));
  await screen.findByText('Report');
  expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
  fireEvent.click(screen.getByRole('link', { name: 'Overview' }));
  await waitFor(() => expect(screen.queryByText('Report')).toBeNull());
  expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
  expect(localStorage.getItem('chronicle.compliance-seen.limited')).toBe('3');
  localStorage.removeItem('chronicle.compliance-seen.limited');
  store.dispatch(studyOperationsApi.util.resetApiState());
});

test('the retention download reports a failed participant load and an empty retry', async () => {
  let failed = true;
  const store = renderLimitedStudy(() => (failed ? Response.json({}, { status: 400 }) : Response.json([])));
  fireEvent.click(await screen.findByRole('button', { name: 'Download' }));
  expect(await screen.findByText('Failed to Load Participants')).toBeTruthy();
  failed = false;
  fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
  expect(await screen.findByText('No participants found for this study.')).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
  store.dispatch(studyOperationsApi.util.resetApiState());
});

test.each([false, true])('retention download can dismiss a load with error: %s and reopen', async (failed) => {
  let ready = false;
  const store = renderLimitedStudy(() =>
    ready ? Response.json([{ participantId: 'one' }]) : failed ? Response.json({}, { status: 400 }) : Response.json([]),
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Download' }));
  const title = failed ? 'Failed to Load Participants' : 'No participants found for this study.';
  await screen.findByText(title);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByText(title)).toBeNull();
  ready = true;
  fireEvent.click(screen.getByRole('button', { name: 'Download' }));
  await screen.findByRole('dialog');
  store.dispatch(studyOperationsApi.util.resetApiState());
});

test('retention download keeps the open draft during a failed background participant refresh', async () => {
  let failed = false;
  const store = renderLimitedStudy(() =>
    failed ? Response.json({}, { status: 400 }) : Response.json([{ participantId: 'one' }]),
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Download' }));
  const field = await screen.findByLabelText<HTMLInputElement>('Filename (Optional)');
  fireEvent.change(field, { target: { value: 'my-export' } });
  failed = true;
  await act(async () => {
    await store.dispatch(
      studyOperationsApi.endpoints.getStudyParticipants.initiate('limited', { forceRefetch: true, subscribe: false }),
    );
  });
  expect(screen.getByLabelText<HTMLInputElement>('Filename (Optional)').value).toBe('my-export');
  store.dispatch(studyOperationsApi.util.resetApiState());
});

describe('study lifecycle action visibility', () => {
  test.each([
    ['2020-01-01T00:00:00Z', 'due'],
    // The server clock reads 1 Jan 2027: 30 days before deletion the warning starts, 31 days before it has not.
    ['2027-01-31T00:00:00Z', 'soon'],
    ['2027-02-01T00:00:00Z', 'scheduled'],
    ['2027-06-01T00:00:00Z', 'scheduled'],
    [null, null],
  ])(
    'shows the deletion date, the warning and the after-date banner by the server clock: %s',
    async (studyDataExpires, notice) => {
      setSystemTime(new Date('2031-01-01T00:00:00Z'));
      window.location.href = 'http://localhost/';
      globalThis.fetch = routeFetch({
        'GET /chronicle/api/web/limits/study/retention': () => Response.json({ studyDataExpires }),
        'GET /chronicle/api/web/study/retention/lifecycle': () => Response.json('ACTIVE'),
        'GET /chronicle/api/web/study/retention': () =>
          Response.json(
            { id: 'retention', title: 'Retention study', modules: {} },
            {
              headers: { Date: 'Fri, 1 Jan 2027 00:00:00 GMT' },
            },
          ),
      });
      const store = createApiStore();
      render(
        <Provider store={store}>
          <MemoryRouter initialEntries={['/studies/retention']}>
            <Routes>
              <Route element={<StudyLayout />} path="/studies/:studyId" />
            </Routes>
          </MemoryRouter>
        </Provider>,
      );
      await waitFor(() =>
        expect(studyOperationsApi.endpoints.getStudyLimits.select('retention')(store.getState()).isSuccess).toBe(true),
      );
      await waitFor(() =>
        expect(document.querySelector('[data-retention]')?.getAttribute('data-retention') ?? null).toBe(notice),
      );
      if (notice === 'due') expect(screen.getByRole('button', { name: 'Download' })).toBeTruthy();
      store.dispatch(studyOperationsApi.util.resetApiState());
    },
  );

  test('hides every management action while lifecycle status is unavailable', () => {
    expect(getStudyLifecycleActionVisibility(undefined)).toEqual(hiddenActions);
    expect(getStudyLifecycleActionVisibility(null)).toEqual(hiddenActions);
  });

  test('fails closed for an unrecognized runtime status', () => {
    expect(getStudyLifecycleActionVisibility('FUTURE_STATUS' as StudyLifecycleStatus)).toEqual(hiddenActions);
  });

  test('shows only the archive action for an active study', () => {
    expect(getStudyLifecycleActionVisibility('ACTIVE')).toEqual({
      showActions: true,
      showArchive: true,
      showDelete: true,
      showEdit: true,
      showRestore: false,
    });
  });

  test('allows archived studies to be edited, restored, or deleted', () => {
    expect(getStudyLifecycleActionVisibility('ARCHIVED')).toEqual({
      showActions: true,
      showArchive: false,
      showDelete: true,
      showEdit: true,
      showRestore: true,
    });
  });

  test('allows only cancellation while a study is quarantined for deletion', () => {
    expect(getStudyLifecycleActionVisibility('SCHEDULED_FOR_DELETION')).toEqual({
      showActions: true,
      showArchive: false,
      showDelete: false,
      showEdit: false,
      showRestore: true,
    });
  });

  test('treats retained data as unavailable while a refetch is pending or failed', () => {
    expect(
      getAuthoritativeStudyLifecycleStatus({
        data: 'ACTIVE',
        isError: false,
        isFetching: false,
        isSuccess: true,
      }),
    ).toBe('ACTIVE');

    for (const queryState of [
      { data: 'ACTIVE' as const, isError: false, isFetching: true, isSuccess: true },
      { data: 'ACTIVE' as const, isError: true, isFetching: false, isSuccess: false },
    ]) {
      expect(getAuthoritativeStudyLifecycleStatus(queryState)).toBeUndefined();
    }
  });

  test('revokes cached ACTIVE actions and an open dialog after an invalid-status refetch', async () => {
    window.location.href = 'http://localhost/';
    let lifecycleStatus = 'ACTIVE';
    let archiveRequests = 0;
    globalThis.fetch = routeFetch({
      'GET /chronicle/api/web/study/cached-active/lifecycle': () => Response.json(lifecycleStatus),
      'POST /chronicle/api/web/study/cached-active/archive': () => {
        archiveRequests += 1;
        return Response.json({});
      },
      'GET /chronicle/api/web/study/cached-active': () =>
        Response.json(
          {
            description: 'Cached lifecycle regression',
            id: 'cached-active',
            modules: {},
            title: 'Cached Active Study',
          },
          { headers: { etag: '"1"' } },
        ),
      'GET /chronicle/api/web/limits/study/cached-active': () => Response.json(null),
    });
    const store = createApiStore();

    render(
      <Provider store={store}>
        <MemoryRouter initialEntries={['/studies/cached-active']}>
          <Routes>
            <Route element={<StudyLayout />} path="/studies/:studyId" />
          </Routes>
        </MemoryRouter>
      </Provider>,
    );

    const actionsTrigger = await screen.findByRole('button', { name: 'Study Actions' });
    // Radix opens its menu on pointerdown, not click.
    fireEvent.pointerDown(actionsTrigger, { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Archive Study' }));
    const dialog = await screen.findByRole('dialog');
    const staleConfirmation = within(dialog).getByRole('button', { name: 'Archive Study' });

    lifecycleStatus = 'FUTURE_STATUS';
    await act(async () => {
      const refetch = store.dispatch(
        studyOperationsApi.endpoints.getStudyLifecycleStatus.initiate('cached-active', { forceRefetch: true }),
      );
      await refetch;
      refetch.unsubscribe();
    });

    expect(screen.queryByRole('button', { name: 'Study Actions' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit Study' })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(/Study lifecycle status is unavailable/)).toBeTruthy();

    fireEvent.click(staleConfirmation);
    await act(async () => {
      await Promise.resolve();
    });
    expect(archiveRequests).toBe(0);

    expect(
      studyOperationsApi.endpoints.getStudyLifecycleStatus.select('cached-active')(store.getState()),
    ).toMatchObject({
      data: 'ACTIVE',
      error: {
        status: 'PARSING_ERROR',
      },
      isError: true,
    });
  });

  test('a study hidden by its pending erasure still offers Cancel deletion and Erase now', async () => {
    window.location.href = 'http://localhost/';
    globalThis.fetch = routeFetch({
      'GET /chronicle/api/web/study/hidden': () => Response.json({ message: 'No study found' }, { status: 404 }),
      'GET /chronicle/api/web/study/hidden/lifecycle': () => Response.json('SCHEDULED_FOR_DELETION'),
      'GET /chronicle/api/web/limits/study/hidden': () => Response.json({ message: 'No study found' }, { status: 404 }),
      'GET /chronicle/api/web/study/hidden/deletions': () =>
        Response.json([
          { operationId: 'op-1', mode: 'STUDY_ERASURE', status: 'QUARANTINED', erasable: true, studyId: 'hidden' },
        ]),
    });
    const store = createApiStore();
    render(
      <Provider store={store}>
        <MemoryRouter initialEntries={['/studies/hidden']}>
          <Routes>
            <Route element={<StudyLayout />} path="/studies/:studyId" />
          </Routes>
        </MemoryRouter>
      </Provider>,
    );

    expect(await screen.findByRole('button', { name: 'Erase Now' })).toBeTruthy();
    fireEvent.pointerDown(await screen.findByRole('button', { name: 'Study Actions' }), { button: 0, ctrlKey: false });
    expect(await screen.findByRole('menuitem', { name: 'Cancel Deletion' })).toBeTruthy();
    store.dispatch(studyOperationsApi.util.resetApiState());
  });

  test('cancels a deletion request through the deletion endpoint instead of unarchive', async () => {
    window.location.href = 'http://localhost/';
    let cancellationRequests = 0;
    let unarchiveRequests = 0;
    globalThis.fetch = routeFetch({
      'GET /chronicle/api/web/study/scheduled/lifecycle': () =>
        new Response(JSON.stringify('SCHEDULED_FOR_DELETION'), {
          headers: { 'content-type': 'application/json' },
          status: 200,
        }),
      'POST /chronicle/api/web/study/scheduled/schedule-delete': (request) => {
        const method = request.method;
        cancellationRequests += 1;
        expect(method).toBe('POST');
        return new Response('{}', { headers: { 'content-type': 'application/json' }, status: 200 });
      },
      'POST /chronicle/api/web/study/scheduled/unarchive': () => {
        unarchiveRequests += 1;
        return new Response('{}', { headers: { 'content-type': 'application/json' }, status: 200 });
      },
      'GET /chronicle/api/web/study/scheduled': () =>
        new Response(
          JSON.stringify({
            description: 'Deletion cancellation regression',
            id: 'scheduled',
            modules: {},
            title: 'Scheduled Study',
          }),
          {
            headers: { 'content-type': 'application/json' },
            status: 200,
          },
        ),
      'GET /chronicle/api/web/limits/study/scheduled': () => Response.json(null),
    });
    const store = createApiStore();

    render(
      <Provider store={store}>
        <MemoryRouter initialEntries={['/studies/scheduled']}>
          <Routes>
            <Route element={<StudyLayout />} path="/studies/:studyId" />
          </Routes>
        </MemoryRouter>
      </Provider>,
    );

    const actionsTrigger = await screen.findByRole('button', { name: 'Study Actions' });
    expect(screen.queryByRole('button', { name: 'Edit Study' })).toBeNull();
    fireEvent.pointerDown(actionsTrigger, { button: 0, ctrlKey: false });
    expect(screen.queryByRole('menuitem', { name: 'Delete Study' })).toBeNull();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Cancel Deletion' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/restore its previous lifecycle state/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel Deletion' }));

    await waitFor(() => expect(cancellationRequests).toBe(1));
    expect(unarchiveRequests).toBe(0);
  });

  test('requests a cancellable deletion with no erase date instead of calling the direct destroy endpoint', async () => {
    window.location.href = 'http://localhost/';
    let scheduleRequests = 0;
    let destroyRequests = 0;
    let requestedQuery = null as string | null; // assigned inside the fetch stub
    globalThis.fetch = routeFetch({
      'GET /chronicle/api/web/study/active/lifecycle': () =>
        new Response(JSON.stringify('ACTIVE'), {
          headers: { 'content-type': 'application/json' },
          status: 200,
        }),
      'DELETE /chronicle/api/web/study/active/schedule-delete': (request) => {
        const method = request.method;
        const url = request.url;
        scheduleRequests += 1;
        expect(method).toBe('DELETE');
        requestedQuery = new URL(url).search;
        return new Response('{}', { headers: { 'content-type': 'application/json' }, status: 200 });
      },
      'DELETE /chronicle/api/web/study/active': () => {
        destroyRequests += 1;
        return new Response('[]', { headers: { 'content-type': 'application/json' }, status: 200 });
      },
      'GET /chronicle/api/web/study/active': () =>
        new Response(
          JSON.stringify({
            description: 'Deletion scheduling regression',
            id: 'active',
            modules: {},
            title: 'Active Study',
          }),
          { headers: { 'content-type': 'application/json' }, status: 200 },
        ),
      'GET /chronicle/api/web/limits/study/active': () => Response.json(null),
    });
    const store = createApiStore();

    render(
      <Provider store={store}>
        <MemoryRouter initialEntries={['/studies/active']}>
          <Routes>
            <Route element={<StudyLayout />} path="/studies/:studyId" />
            <Route element={<div>Study list</div>} path="/studies" />
          </Routes>
        </MemoryRouter>
      </Provider>,
    );

    const actionsTrigger = await screen.findByRole('button', { name: 'Study Actions' });
    fireEvent.pointerDown(actionsTrigger, { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete Study' }));
    const dialog = await screen.findByRole('dialog');
    const confirmationInput = within(dialog).getByRole('textbox');
    const confirmationTitle = confirmationInput.getAttribute('placeholder');
    expect(confirmationTitle).toBeTruthy();
    fireEvent.change(confirmationInput, { target: { value: confirmationTitle } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Request Deletion' }));

    await waitFor(() => expect(scheduleRequests).toBe(1));
    expect(destroyRequests).toBe(0);
    // No date reaches the server: time never starts an erasure.
    expect(requestedQuery).toBe('');
  });
});

test.each([...STUDY_LIFECYCLE_STATUSES])('mutation refusals stay inside lifecycle dialogs for %s', async (status) => {
  const visibility = visibilityFor(status);
  const actions = [
    ...(visibility.showArchive ? ['Archive Study'] : []),
    ...(visibility.showRestore ? [status === 'SCHEDULED_FOR_DELETION' ? 'Cancel Deletion' : 'Restore Study'] : []),
    ...(visibility.showDelete ? ['Delete Study'] : []),
  ];
  for (const label of actions) {
    globalThis.fetch = routeFetch({
      'GET /chronicle/api/web/study/dialog-errors': () =>
        Response.json({ id: 'dialog-errors', title: 'Study', modules: {} }, { headers: { etag: '"1"' } }),
      'GET /chronicle/api/web/study/dialog-errors/lifecycle': () => Response.json(status),
      'GET /chronicle/api/web/limits/study/dialog-errors': () => Response.json(null),
      ...Object.fromEntries(
        ['POST archive', 'POST unarchive', 'POST schedule-delete', 'DELETE schedule-delete'].map((operation) => {
          const [method, path] = operation.split(' ');
          return [
            `${method} /chronicle/api/web/study/dialog-errors/${path}`,
            () => Response.json({ message: 'Mutation refused' }, { status: 409 }),
          ];
        }),
      ),
    });
    const store = createApiStore();
    render(
      <Provider store={store}>
        <MemoryRouter initialEntries={['/studies/dialog-errors']}>
          <Routes>
            <Route element={<StudyLayout />} path="/studies/:studyId" />
          </Routes>
        </MemoryRouter>
      </Provider>,
    );
    fireEvent.pointerDown(await screen.findByRole('button', { name: 'Study Actions' }), { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole('menuitem', { name: label }));
    const dialog = await screen.findByRole('dialog');
    if (label === 'Delete Study') {
      // Type the title the dialog asks for: other files' module mocks can change the summary it shows.
      const confirmation = within(dialog).getByRole('textbox');
      fireEvent.change(confirmation, { target: { value: confirmation.getAttribute('placeholder') } });
    }
    fireEvent.click(
      within(dialog).getByRole('button', { name: label === 'Delete Study' ? 'Request Deletion' : label }),
    );
    expect((await within(dialog).findByRole('alert')).textContent).toContain('Mutation refused');
    expect(screen.getByRole('dialog')).toBe(dialog);
    cleanup();
    store.dispatch(studyOperationsApi.util.resetApiState());
  }
});

test('archive sends the revision the page shows and a conflict shows the server message', async () => {
  window.location.href = 'http://localhost/';
  const ifMatch: (string | null)[] = [];
  const conflict = 'This study changed in another window. Refresh to see its current state.';
  globalThis.fetch = routeFetch({
    'GET /chronicle/api/web/study/revisioned/lifecycle': () => Response.json('ACTIVE'),
    'POST /chronicle/api/web/study/revisioned/archive': (request) => {
      ifMatch.push(request.headers.get('If-Match'));
      return Response.json({ message: conflict }, { status: 412 });
    },
    'GET /chronicle/api/web/study/revisioned': () =>
      Response.json({ id: 'revisioned', modules: {}, title: 'Revisioned Study' }, { headers: { etag: '"9"' } }),
    'GET /chronicle/api/web/limits/study/revisioned': () => Response.json(null),
  });
  const store = createApiStore();
  render(
    <Provider store={store}>
      <MemoryRouter initialEntries={['/studies/revisioned']}>
        <Routes>
          <Route element={<StudyLayout />} path="/studies/:studyId" />
        </Routes>
      </MemoryRouter>
    </Provider>,
  );
  fireEvent.pointerDown(await screen.findByRole('button', { name: 'Study Actions' }), { button: 0, ctrlKey: false });
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Archive Study' }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Archive Study' }));
  expect((await within(dialog).findByRole('alert')).textContent).toBe(conflict);
  expect(ifMatch).toEqual(['"9"']);
  store.dispatch(studyOperationsApi.util.resetApiState());
});

test.each([
  ['ACTIVE', 'Archive Study'],
  ['ARCHIVED', 'Restore Study'],
] as const)('%s: %s waits for the study revision instead of sending a blind write', async (status, label) => {
  const writes: string[] = [];
  globalThis.fetch = routeFetch({
    'POST /chronicle/api/web/study/unread/archive': () => {
      writes.push('archive');
      return Response.json({});
    },
    'POST /chronicle/api/web/study/unread/unarchive': () => {
      writes.push('unarchive');
      return Response.json({});
    },
  });
  const store = createApiStore();
  const view = (settingsRevision: string | undefined) => (
    <Provider store={store}>
      <StudyLifecycleActions settingsRevision={settingsRevision} status={status} studyId="unread" title="Unread" />
    </Provider>
  );
  const { rerender } = render(view(undefined));
  fireEvent.pointerDown(screen.getByRole('button', { name: 'Study Actions' }), { button: 0, ctrlKey: false });
  const item = await screen.findByRole('menuitem', { name: label });
  expect(item.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(item);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(writes).toEqual([]);
  rerender(view('"4"'));
  await waitFor(() => expect(screen.getByRole('menuitem', { name: label }).getAttribute('aria-disabled')).toBeNull());
  store.dispatch(studyOperationsApi.util.resetApiState());
});

test('Cancel deletion needs no study revision', async () => {
  const store = createApiStore();
  render(
    <Provider store={store}>
      <StudyLifecycleActions status="SCHEDULED_FOR_DELETION" studyId="unread" title="Unread" />
    </Provider>,
  );
  fireEvent.pointerDown(screen.getByRole('button', { name: 'Study Actions' }), { button: 0, ctrlKey: false });
  const item = await screen.findByRole('menuitem', { name: 'Cancel Deletion' });
  expect(item.getAttribute('aria-disabled')).toBeNull();
  fireEvent.click(item);
  expect(await screen.findByRole('dialog')).toBeTruthy();
  store.dispatch(studyOperationsApi.util.resetApiState());
});

// Another researcher can archive the study while this page is open; its lifecycle must refresh when the summary does.
test('the lifecycle status refreshes on the same terms as the study summary', async () => {
  window.location.href = 'http://localhost/';
  const requests = { lifecycle: 0, summary: 0 };
  globalThis.fetch = routeFetch({
    'GET /chronicle/api/web/study/refresh/lifecycle': () => {
      requests.lifecycle += 1;
      return Response.json('ACTIVE');
    },
    'GET /chronicle/api/web/study/refresh': () => {
      requests.summary += 1;
      return Response.json({ id: 'refresh', modules: {}, title: 'Refreshed study' }, { headers: { etag: '"1"' } });
    },
    'GET /chronicle/api/web/limits/study/refresh': () => Response.json(null),
  });
  const store = createApiStore();
  const page = () => (
    <Provider store={store}>
      <MemoryRouter initialEntries={['/studies/refresh']}>
        <Routes>
          <Route element={<StudyLayout />} path="/studies/:studyId" />
        </Routes>
      </MemoryRouter>
    </Provider>
  );
  const first = render(page());
  await screen.findByRole('button', { name: 'Study Actions' });
  first.unmount();
  render(page());
  await waitFor(() => expect(requests.summary).toBe(2));
  await waitFor(() => expect(requests).toEqual({ lifecycle: 2, summary: 2 }));
});
