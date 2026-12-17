import { afterEach, expect, setSystemTime, test } from 'bun:test';
import { waitFor } from '@testing-library/react';
import { installRelativeRequest, routeFetch } from '@/test/http-fixtures';
import { createApiStore } from '@/test/study-operations-store';
import type { components, operations } from '@/types/chronicle-api.generated';
import { requireSettingsRevision, statusIfMatch } from './settings-revision';
import { studyOperationsApi } from './study-operations-api';

const originalFetch = globalThis.fetch;
let restoreRequest: () => void;
afterEach(() => {
  setSystemTime();
  globalThis.fetch = originalFetch;
  restoreRequest();
});
function store() {
  restoreRequest = installRelativeRequest();
  return createApiStore();
}

test('researcher create retries preserve one key and exact body for each logical intent on all three routes', async () => {
  const app = store();
  const requests: { key: string | null; body: string; path: string }[] = [];
  globalThis.fetch = routeFetch(
    Object.fromEntries(
      [
        '/chronicle/api/web/study',
        '/chronicle/api/web/survey/study/questionnaire',
        '/chronicle/api/web/study/study/api-keys',
      ].map((path) => [
        `POST ${path}`,
        async (request: Request) => {
          requests.push({
            key: request.headers.get('Idempotency-Key'),
            body: await request.text(),
            path: new URL(request.url).pathname,
          });
          if (requests.length % 2 === 1) throw new TypeError('lost response');
          return Response.json('created');
        },
      ]),
    ),
  );
  const e = studyOperationsApi.endpoints;
  const operations = [
    () => app.dispatch(e.createStudy.initiate({ study: { title: 'Study' }, idempotencyKey: 'study-intent' })),
    () =>
      app.dispatch(
        e.createQuestionnaire.initiate({
          studyId: 'study',
          questionnaire: { title: 'Survey', description: '', questions: [], active: true },
          idempotencyKey: 'survey-intent',
        }),
      ),
    () =>
      app.dispatch(
        e.createStudyApiKey.initiate({
          studyId: 'study',
          name: 'Integration',
          scope: 'READ_ONLY',
          expiresInDays: 1,
          idempotencyKey: 'key-intent',
        }),
      ),
  ];
  for (const send of operations) {
    expect((await send()).error).toBeDefined();
    expect((await send()).error).toBeUndefined();
    const first = requests.at(-2);
    const retry = requests.at(-1);
    expect(first?.key).toBeTruthy();
    expect(retry).toEqual(first);
    expect(first?.body).not.toContain('idempotencyKey');
  }
  expect(new Set(requests.map((r) => r.path)).size).toBe(3);
  app.dispatch(studyOperationsApi.util.resetApiState());
});

for (const resource of ['annotations', 'questionnaire'] as const) {
  test(`${resource} editor snapshots carry their own ETag and stale writes cannot borrow a newer revision`, async () => {
    const app = store();
    let revision = '"first"';
    const writes: (string | null)[] = [];
    const path =
      resource === 'annotations'
        ? '/chronicle/api/web/study/study/participant/participant/annotations'
        : '/chronicle/api/web/survey/study/questionnaire/q';
    globalThis.fetch = routeFetch({
      [`PATCH ${path}`]: (request) => {
        writes.push(request.headers.get('If-Match'));
        return Response.json({}, { status: request.headers.get('If-Match') === revision ? 200 : 412 });
      },
      [`GET ${path}`]: () =>
        Response.json(
          resource === 'annotations'
            ? { participantNotes: 'locked content', participantTags: [] }
            : { id: 'q', title: 'locked content', questions: [], active: true },
          { headers: { etag: revision } },
        ),
    });
    const e = studyOperationsApi.endpoints;
    const load = () =>
      resource === 'annotations'
        ? app
            .dispatch(e.loadParticipantAnnotations.initiate({ studyId: 'study', participantId: 'participant' }))
            .unwrap()
        : app.dispatch(e.loadQuestionnaire.initiate({ studyId: 'study', questionnaireId: 'q' })).unwrap();
    const snapshot = await load();
    expect(snapshot.revision).toBe('"first"');
    revision = '"second"';
    await load();
    const result =
      resource === 'annotations'
        ? await app.dispatch(
            e.updateParticipantAnnotations.initiate({
              studyId: 'study',
              participantId: 'participant',
              annotations: { participantNotes: 'unsaved draft' },
              ifMatch: snapshot.revision,
            }),
          )
        : await app.dispatch(
            e.updateQuestionnaire.initiate({
              studyId: 'study',
              questionnaireId: 'q',
              questionnaire: { title: 'unsaved draft', description: '', active: true, questions: [] },
              ifMatch: snapshot.revision,
            }),
          );
    expect(writes).toEqual(['"first"']);
    expect(result.error).toMatchObject({ status: 412 });
    app.dispatch(studyOperationsApi.util.resetApiState());
  });
}

test('access-code issuance escapes ids and leaves the enrollment expiry to server time', async () => {
  const app = store();
  const now = new Date('2027-01-01T00:00:00Z');
  setSystemTime(new Date('2027-01-03T00:00:00Z'));
  const requests: { path: string; body: Record<string, unknown>; method: string | undefined }[] = [];
  globalThis.fetch = routeFetch({
    'POST /chronicle/api/web/study/study%2F1/participant/participant%2F1/form-access-codes': async (request) => {
      const body = (await request.json()) as Record<string, unknown>;
      requests.push({
        path: new URL(request.url).pathname,
        body,
        method: request.method,
      });
      if (typeof body.expiresAt === 'string' && Date.parse(body.expiresAt) - now.getTime() > 30 * 86_400_000)
        return Response.json({ message: 'Access code expiry exceeds 30 days' }, { status: 400 });
      return Response.json({ accessCode: 'a'.repeat(32) });
    },
  });
  for (const formKind of ['ENROLLMENT', 'TIME_USE_DIARY'] as const) {
    const issued = await app
      .dispatch(
        studyOperationsApi.endpoints.issueParticipantAccessCode.initiate({
          studyId: 'study/1',
          participantId: 'participant/1',
          formKind,
          ...(formKind === 'TIME_USE_DIARY' ? { logicalDate: '2026-10-06' } : {}),
        }),
      )
      .unwrap();
    expect(issued.accessCode).toBe('a'.repeat(32));
  }
  expect(requests.map(({ path, method }) => [path, method])).toEqual([
    ['/chronicle/api/web/study/study%2F1/participant/participant%2F1/form-access-codes', 'POST'],
    ['/chronicle/api/web/study/study%2F1/participant/participant%2F1/form-access-codes', 'POST'],
  ]);
  expect(requests[0]?.body).toEqual({ formKind: 'ENROLLMENT' });
  expect(requests[1]?.body).toEqual({ formKind: 'TIME_USE_DIARY', logicalDate: '2026-10-06' });
  app.dispatch(studyOperationsApi.util.resetApiState());
});

test('Erase now refreshes the study’s deletion list with the server’s new status', async () => {
  const app = store();
  const e = studyOperationsApi.endpoints;
  const operation = {
    mode: 'WITHDRAW_AND_ERASE',
    operationId: 'op',
    requestedAt: '2026-10-22T00:00:00Z',
    status: 'QUARANTINED',
    studyId: 'study',
  };
  globalThis.fetch = routeFetch({
    'GET /chronicle/api/web/study/study/deletions': () => Response.json([operation]),
    'POST /chronicle/api/web/study/study/deletions/op/erase': () => {
      operation.status = 'ERASING';
      return Response.json(operation);
    },
  });
  const statuses = () =>
    e.getStudyDeletions
      .select('study')(app.getState())
      .data?.map(({ status }) => status);
  const list = app.dispatch(e.getStudyDeletions.initiate('study'));
  await list;
  expect(statuses()).toEqual(['QUARANTINED']);

  await app.dispatch(e.eraseDeletion.initiate({ operationId: 'op', studyId: 'study' })).unwrap();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await app.dispatch(e.getStudyDeletions.initiate('study')).unwrap();

  expect(statuses()).toEqual(['ERASING']);
  list.unsubscribe();
});

test.each(['updateStudySettings', 'setStudyLimits', 'updateStudy'] as const)(
  '%s refreshes an open settings audit with the change it recorded',
  async (write) => {
    const app = store();
    const e = studyOperationsApi.endpoints;
    const audit: unknown[] = [];
    const recordChange = (request: Request) => {
      expect(request.headers.get('If-Match')).toBe('"4-gzip"');
      audit.push({ id: `change-${audit.length}`, settingKey: 'Notifications' });
      return Response.json({});
    };
    globalThis.fetch = routeFetch({
      'GET /chronicle/api/web/study/study/settings/audit': () => Response.json(audit),
      'PATCH /chronicle/api/web/study/study/settings/type/Notifications': recordChange,
      'PUT /chronicle/api/web/limits/study/study': recordChange,
      'PATCH /chronicle/api/web/study/study': recordChange,
    });
    const entries = () => e.getStudySettingsAudit.select({ studyId: 'study' })(app.getState()).data;
    const view = app.dispatch(e.getStudySettingsAudit.initiate({ studyId: 'study' }));
    await view;
    expect(entries()).toEqual([]);

    const revision = { studyId: 'study', ifMatch: '"4-gzip"' };
    const writes = {
      setStudyLimits: () => app.dispatch(e.setStudyLimits.initiate({ limits: {}, ...revision })).unwrap(),
      updateStudy: () => app.dispatch(e.updateStudy.initiate({ study: { title: 'Renamed' }, ...revision })).unwrap(),
      updateStudySettings: () =>
        app
          .dispatch(e.updateStudySettings.initiate({ setting: {}, settingType: 'Notifications', ...revision }))
          .unwrap(),
    };
    await writes[write]();
    await waitFor(() => expect(entries()).toHaveLength(1));
    view.unsubscribe();
  },
);

test('registration sends a writable status and participant reads retain derived statuses', async () => {
  type Registration = operations['registerParticipant']['requestBody']['content']['application/json'];
  const expected = {
    participantId: 'p1',
    candidate: { id: '00000000-0000-0000-0000-000000000000' },
    participationStatus: 'ENROLLED',
  } satisfies Registration;
  const readOnly = [
    'ERASED',
    'UNKNOWN',
  ] as const satisfies readonly components['schemas']['Participant']['participationStatus'][];
  // @ts-expect-error ERASED is derived on reads.
  const erased: Registration = { ...expected, participationStatus: readOnly[0] };
  // @ts-expect-error UNKNOWN is a read fallback.
  const unknown: Registration = { ...expected, participationStatus: readOnly[1] };
  const app = store();
  const id = '11111111-1111-4111-8111-111111111111';
  globalThis.fetch = routeFetch({
    'POST /chronicle/api/web/study/study/participant': async (request) => {
      expect(await request.json()).toEqual(expected);
      return Response.json(id);
    },
    'GET /chronicle/api/web/study/study/participants': () =>
      Response.json([erased, { ...unknown, participantId: 'p2' }]),
  });
  const endpoints = studyOperationsApi.endpoints;
  const write = endpoints.registerParticipant.initiate({ participantId: 'p1', studyId: 'study' });
  expect(await app.dispatch(write).unwrap()).toBe(id);
  const participants = await app
    .dispatch(endpoints.getStudyParticipants.initiate('study', { subscribe: false }))
    .unwrap();
  expect(participants.map((participant) => participant.participationStatus)).toEqual([...readOnly]);
});

test('participation status accepts an empty 204 and sends the selected writable status', async () => {
  const app = store();
  const observed: string[] = [];
  globalThis.fetch = routeFetch({
    'PATCH /chronicle/api/web/study/study/participant/p1/status': (request) => {
      observed.push(new URL(request.url).searchParams.get('participationStatus') ?? '');
      return new Response(null, { status: 204 });
    },
  });
  const statuses = ['PAUSED', 'ENROLLED', 'COLLECTION_COMPLETED', 'NOT_ENROLLED'] as const;
  for (const status of statuses) {
    const write = studyOperationsApi.endpoints.updateParticipationStatus.initiate({
      studyId: 'study',
      participantId: 'p1',
      ifMatch: '"3"',
      status,
    });
    expect(await app.dispatch(write).unwrap()).toBeUndefined();
  }
  expect(observed).toEqual([...statuses]);
});

test('status, processing-block and lifecycle writes send the revision the page read and refetch it on 412', async () => {
  const app = store();
  const base = '/chronicle/api/web/study/study';
  const sent: Record<string, string | null> = {};
  const reads = { participants: 0, study: 0, lifecycle: 0 };
  const conflict = (key: string) => (request: Request) => {
    sent[key] = request.headers.get('If-Match');
    return Response.json({ message: 'This study changed in another window.' }, { status: 412 });
  };
  globalThis.fetch = routeFetch({
    [`GET ${base}/participants`]: () => {
      reads.participants += 1;
      return Response.json([{ participantId: 'p1', participationStatus: 'ENROLLED', statusRevision: 3 }]);
    },
    [`GET ${base}`]: () => {
      reads.study += 1;
      return Response.json({ id: 'study', title: 'Study' }, { headers: { etag: '"113-gzip"' } });
    },
    [`GET ${base}/lifecycle`]: () => {
      reads.lifecycle += 1;
      return Response.json('ACTIVE');
    },
    [`PATCH ${base}/participant/p1/status`]: conflict('status'),
    [`POST ${base}/participant/p1/processing-block`]: conflict('block'),
    [`DELETE ${base}/participant/p1/processing-block`]: conflict('unblock'),
    [`POST ${base}/archive`]: conflict('archive'),
    [`POST ${base}/unarchive`]: conflict('unarchive'),
  });
  const e = studyOperationsApi.endpoints;
  const participants = app.dispatch(e.getStudyParticipants.initiate('study'));
  const summary = app.dispatch(e.getStudySummary.initiate('study'));
  const lifecycle = app.dispatch(e.getStudyLifecycleStatus.initiate('study'));
  const participant = (await participants).data?.[0];
  const ifMatch = requireSettingsRevision((await summary).data?.settingsRevision);
  await lifecycle;
  expect(participant?.statusRevision).toBe(3);
  expect(ifMatch).toBe('"113-gzip"');
  const p1 = {
    studyId: 'study',
    participantId: 'p1',
    ifMatch: requireSettingsRevision(statusIfMatch(participant?.statusRevision)),
  };
  const writes: [keyof typeof reads, () => Promise<{ error?: unknown }>][] = [
    ['participants', () => app.dispatch(e.updateParticipationStatus.initiate({ ...p1, status: 'PAUSED' }))],
    [
      'participants',
      () => app.dispatch(e.setParticipantProcessingBlock.initiate({ ...p1, blocked: true, reason: 'Review' })),
    ],
    ['participants', () => app.dispatch(e.setParticipantProcessingBlock.initiate({ ...p1, blocked: false }))],
    ['lifecycle', () => app.dispatch(e.archiveStudy.initiate({ studyId: 'study', ifMatch }))],
    ['study', () => app.dispatch(e.unarchiveStudy.initiate({ studyId: 'study', ifMatch }))],
  ];
  for (const [refetched, write] of writes) {
    const before = reads[refetched];
    expect((await write()).error).toMatchObject({ status: 412 });
    // The conflict refetches what the page shows, so the next try starts from the other window's change.
    await waitFor(() => expect(reads[refetched]).toBeGreaterThan(before));
  }
  expect(sent).toEqual({ status: '"3"', block: '"3"', unblock: '"3"', archive: '"113-gzip"', unarchive: '"113-gzip"' });
  for (const subscription of [participants, summary, lifecycle]) subscription.unsubscribe();
  app.dispatch(studyOperationsApi.util.resetApiState());
});
