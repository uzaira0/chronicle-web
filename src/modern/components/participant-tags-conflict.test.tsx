import { afterEach, expect, jest, mock, test } from 'bun:test';
import { chromium } from '@playwright/test';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router';
import { SessionBootstrap } from '@/app/session-bootstrap';
import { LanguageProvider } from '@/i18n';
import english from '@/i18n/en/translation.json';
import { AUTH_DASHBOARD_LOGIN_ENDPOINT } from '@/lib/auth-endpoints';
import { bootstrapSession, expireSession, logoutSession, SESSION_STATUS } from '@/state/session-slice';
import { store as dashboardStore } from '@/state/store';
import { studyOperationsApi } from '@/state/study-operations-api';
import { leaveIsBlocked } from '@/test/browser-env';
import { installRelativeRequest, routeFetch } from '@/test/http-fixtures';
import { createApiStore } from '@/test/study-operations-store';
import { ParticipantTagsEditor } from './participant-tags-editor';

/** The tags the editor shows, by their remove buttons. */
const shownTags = () =>
  screen
    .queryAllByRole('button', { name: /^Remove Tag / })
    .map((button) => button.getAttribute('aria-label')?.slice('Remove Tag '.length));

const savedFetch = globalThis.fetch;
let restoreRequest: () => void;
afterEach(() => {
  cleanup();
  dashboardStore.dispatch(studyOperationsApi.util.resetApiState());
  dashboardStore.dispatch(logoutSession.fulfilled(undefined, 'test-reset', undefined));
  globalThis.fetch = savedFetch;
  restoreRequest();
});

test('tags load a locked snapshot, preserve a rejected draft, and reload only when explicitly discarded', async () => {
  restoreRequest = installRelativeRequest();
  let revision = '"one"';
  const sent: { tag: string | null; body: string }[] = [];
  let closed = false;
  globalThis.fetch = routeFetch({
    'PATCH /chronicle/api/web/study/study/participant/p/annotations': async (request) => {
      sent.push({ tag: request.headers.get('If-Match'), body: await request.text() });
      return Response.json({}, { status: 412 });
    },
    'GET /chronicle/api/web/study/study/participant/p/annotations': () =>
      Response.json(
        {
          participantTags: revision === '"one"' ? ['locked'] : ['latest'],
        },
        { headers: { etag: revision } },
      ),
  });
  const store = createApiStore();
  render(
    <Provider store={store}>
      <LanguageProvider initialSearch="">
        <ParticipantTagsEditor
          studyId="study"
          participant={{ participantId: 'p', participantTags: ['cached'] } as never}
          onClose={() => {
            closed = true;
          }}
        />
      </LanguageProvider>
    </Provider>,
  );
  await waitFor(() => expect(shownTags()).toEqual(['locked']));
  expect(leaveIsBlocked()).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Remove Tag locked' }));
  expect(leaveIsBlocked()).toBe(true);
  revision = '"two"';
  fireEvent.click(screen.getByRole('button', { name: 'Save Tags' }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Your draft is still here'));
  expect(sent).toEqual([{ tag: '"one"', body: JSON.stringify({ participantTags: [] }) }]);
  expect(shownTags()).toEqual([]);
  expect(closed).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Discard Draft and Reload Latest' }));
  await waitFor(() => expect(shownTags()).toEqual(['latest']));
  expect(leaveIsBlocked()).toBe(false);
  store.dispatch(studyOperationsApi.util.resetApiState());
});

test('every tag control is disabled until a pending save completes', async () => {
  restoreRequest = installRelativeRequest();
  const response = Promise.withResolvers<Response>();
  const sent: unknown[] = [];
  const onClose = mock(() => undefined);
  globalThis.fetch = routeFetch({
    'GET /chronicle/api/web/study/study/participant/p/annotations': () =>
      Response.json({ participantTags: ['original'] }, { headers: { etag: '"one"' } }),
    'PATCH /chronicle/api/web/study/study/participant/p/annotations': async (request) => {
      sent.push(await request.json());
      return response.promise;
    },
  });
  const store = createApiStore();
  render(
    <Provider store={store}>
      <ParticipantTagsEditor
        studyId="study"
        participant={{ participantId: 'p', participantTags: [] } as never}
        onClose={onClose}
      />
    </Provider>,
  );
  await waitFor(() => expect(shownTags()).toEqual(['original']));
  fireEvent.change(screen.getByLabelText('Tags'), { target: { value: 'draft-tag' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save Tags' }));
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent).toEqual([{ participantTags: ['original', 'draft-tag'] }]);
  const controls = [
    screen.getByLabelText('Tags'),
    screen.getByRole('button', { name: 'Add Tag' }),
    screen.getByRole('button', { name: 'Remove Tag original' }),
  ];
  for (const control of controls) {
    expect(control.matches(':disabled') || control.closest('fieldset[disabled]') !== null).toBe(true);
  }
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(screen.getByRole('dialog').outerHTML);
    for (const control of [
      page.getByLabel('Tags', { exact: true }),
      page.getByRole('button', { name: 'Add Tag' }),
      page.getByRole('button', { name: 'Remove Tag original' }),
    ]) {
      expect(await control.isDisabled()).toBe(true);
      await control.evaluate((element) => {
        const field = element as HTMLElement;
        field.focus();
        field.click();
      });
      await page.keyboard.insertText('pending edit');
    }
    expect(await page.getByLabel('Tags', { exact: true }).inputValue()).toBe('draft-tag');
  } finally {
    await browser.close();
  }
  expect(screen.getByLabelText<HTMLInputElement>('Tags').value).toBe('draft-tag');
  expect(screen.getByRole('button', { name: 'Remove Tag original' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Remove Tag draft-tag' })).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
  await act(() => {
    response.resolve(Response.json({}));
    return response.promise;
  });
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(sent).toEqual([{ participantTags: ['original', 'draft-tag'] }]);
  store.dispatch(studyOperationsApi.util.resetApiState());
});

test('tags retain their draft and original revision through idle lock and password reauthentication', async () => {
  restoreRequest = installRelativeRequest();
  const session = {
    ...dashboardStore.getState().session,
    csrfToken: 'test-csrf',
    expiresAt: null,
    idleExpiresAt: null,
    status: SESSION_STATUS.authenticated,
    tokenSource: 'dashboard-login' as const,
    user: { id: 'researcher', email: null, name: 'Researcher', roles: [] },
  };
  let loads = 0;
  const sent: { tag: string | null; body: string }[] = [];
  globalThis.fetch = routeFetch({
    [`POST ${AUTH_DASHBOARD_LOGIN_ENDPOINT}`]: () => Response.json({ ...session, authenticated: true }),
    'PATCH /chronicle/api/web/study/study/participant/p/annotations': async (request) => {
      sent.push({ tag: request.headers.get('If-Match'), body: await request.text() });
      return Response.json({}, { status: 412 });
    },
    'GET /chronicle/api/web/study/study/participant/p/annotations': () => {
      loads += 1;
      return Response.json(
        { participantTags: loads === 1 ? ['original'] : ['new-server-tag'] },
        { headers: { etag: loads === 1 ? '"one"' : '"two"' } },
      );
    },
  });
  dashboardStore.dispatch(bootstrapSession.fulfilled(session, 'test-session', undefined));
  render(
    <Provider store={dashboardStore}>
      <MemoryRouter>
        <SessionBootstrap>
          <ParticipantTagsEditor
            studyId="study"
            participant={{ participantId: 'p', participantTags: [] } as never}
            onClose={() => undefined}
          />
        </SessionBootstrap>
      </MemoryRouter>
    </Provider>,
  );
  await waitFor(() => expect(shownTags()).toEqual(['original']));
  fireEvent.click(screen.getByRole('button', { name: 'Remove Tag original' }));
  fireEvent.change(screen.getByLabelText('Tags'), { target: { value: 'draft-tag' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add Tag' }));
  await act(() => dashboardStore.dispatch(expireSession()));
  const password = await screen.findByLabelText(/dashboard password/i);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(leaveIsBlocked()).toBe(true);
  fireEvent.change(password, { target: { value: 'test-password' } });
  fireEvent.click(screen.getByRole('button', { name: /sign in/i }));
  await screen.findByRole('dialog');
  await waitFor(() =>
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save Tags' }).disabled).toBe(false),
  );
  expect(shownTags()).toEqual(['draft-tag']);
  expect(loads).toBe(1);
  fireEvent.click(screen.getByRole('button', { name: 'Save Tags' }));
  await screen.findByRole('alert');
  expect(sent).toEqual([{ tag: '"one"', body: JSON.stringify({ participantTags: ['draft-tag'] }) }]);
});

test('a pending save cannot be dismissed, and a failed save keeps the draft until a confirmed discard', async () => {
  restoreRequest = installRelativeRequest();
  const response = Promise.withResolvers<Response>();
  const onClose = mock(() => undefined);
  const prompts: string[] = [];
  const savedConfirmDescriptor = Object.getOwnPropertyDescriptor(window, 'confirm');
  window.confirm = (message?: string) => {
    prompts.push(String(message));
    return false;
  };
  globalThis.fetch = routeFetch({
    'GET /chronicle/api/web/study/study/participant/p/annotations': () =>
      Response.json({ participantTags: ['saved'] }, { headers: { etag: '"one"' } }),
    'PATCH /chronicle/api/web/study/study/participant/p/annotations': () => response.promise,
  });
  const store = createApiStore();
  try {
    jest.useFakeTimers();
    render(
      <Provider store={store}>
        <ParticipantTagsEditor
          studyId="study"
          participant={{ participantId: 'p', participantTags: [] } as never}
          onClose={onClose}
        />
      </Provider>,
    );
    await act(() => jest.advanceTimersByTime(0));
    jest.useRealTimers();
    await waitFor(() => expect(shownTags()).toEqual(['saved']));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Tag saved' }));
    fireEvent.change(screen.getByLabelText('Tags'), { target: { value: 'unsent' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add Tag' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Tags' }));
    await waitFor(() => expect(screen.getByLabelText('Tags').closest('fieldset[disabled]')).not.toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    fireEvent.pointerDown(document.body, { button: 0, pointerType: 'mouse' });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).not.toHaveBeenCalled();
    expect(prompts).toEqual([]);

    await act(() => {
      response.resolve(Response.json({ message: 'Annotations unavailable' }, { status: 503 }));
      return response.promise;
    });
    await screen.findByRole('alert');
    expect(shownTags()).toEqual(['unsent']);
    // The draft now exists only here: dismissing asks first, and declining keeps the editor.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    fireEvent.pointerDown(document.body, { button: 0, pointerType: 'mouse' });
    expect(prompts).toEqual([english.common.leave_unsaved, english.common.leave_unsaved, english.common.leave_unsaved]);
    expect(onClose).not.toHaveBeenCalled();
    expect(shownTags()).toEqual(['unsent']);
    expect(screen.getByRole('alert')).toBeTruthy();
  } finally {
    jest.useRealTimers();
    if (savedConfirmDescriptor) Object.defineProperty(window, 'confirm', savedConfirmDescriptor);
    else Reflect.deleteProperty(window, 'confirm');
    store.dispatch(studyOperationsApi.util.resetApiState());
  }
});

// A dropped connection while opening the editor must not leave the cached (possibly stale) tags saveable: the editor
// stays locked until a reload reads the server's revision. Tags typed with Enter are added once and saved.
test('a failed tags load keeps the editor locked until reload, and Enter adds each tag once', async () => {
  restoreRequest = installRelativeRequest();
  let loadStatus = 503;
  const sent: { tag: string | null; body: unknown }[] = [];
  const onClose = mock(() => undefined);
  globalThis.fetch = routeFetch({
    'GET /chronicle/api/web/study/study/participant/p/annotations': () =>
      loadStatus === 200
        ? Response.json({ participantTags: ['wave-1'] }, { headers: { etag: '"one"' } })
        : Response.json({}, { status: loadStatus }),
    'PATCH /chronicle/api/web/study/study/participant/p/annotations': async (request) => {
      sent.push({ tag: request.headers.get('If-Match'), body: await request.json() });
      return Response.json({});
    },
  });
  const store = createApiStore();
  render(
    <Provider store={store}>
      <ParticipantTagsEditor
        studyId="study"
        participant={{ participantId: 'p', participantTags: ['cached'] } as never}
        onClose={onClose}
      />
    </Provider>,
  );
  expect((await screen.findByRole('alert')).textContent).toContain('Unable to load the tags.');
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save Tags' }).disabled).toBe(true);
  expect(screen.getByLabelText('Tags').closest('fieldset[disabled]')).not.toBeNull();

  loadStatus = 200;
  fireEvent.click(screen.getByRole('button', { name: english.writes.reload_discard }));
  await waitFor(() => expect(shownTags()).toEqual(['wave-1']));
  expect(screen.queryByRole('alert')).toBeNull();
  const tagInput = screen.getByLabelText<HTMLInputElement>('Tags');
  for (const value of ['  consent-call ', 'consent-call']) {
    fireEvent.change(tagInput, { target: { value } });
    fireEvent.keyDown(tagInput, { key: 'Enter' });
    expect(tagInput.value).toBe('');
  }
  expect(screen.getAllByRole('button', { name: 'Remove Tag consent-call' })).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Save Tags' }));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(sent).toEqual([{ tag: '"one"', body: { participantTags: ['wave-1', 'consent-call'] } }]);
  store.dispatch(studyOperationsApi.util.resetApiState());
});

test('typing a pending tag protects Cancel and saves it without Enter', async () => {
  restoreRequest = installRelativeRequest();
  const sent: unknown[] = [];
  const onClose = mock(() => undefined);
  const savedConfirmDescriptor = Object.getOwnPropertyDescriptor(window, 'confirm');
  const confirm = mock(() => false);
  window.confirm = confirm;
  globalThis.fetch = routeFetch({
    'GET /chronicle/api/web/study/study/participant/p/annotations': () =>
      Response.json({ participantTags: ['original'] }, { headers: { etag: '"one"' } }),
    'PATCH /chronicle/api/web/study/study/participant/p/annotations': async (request) => {
      sent.push(await request.json());
      return Response.json({});
    },
  });
  const store = createApiStore();
  try {
    render(
      <Provider store={store}>
        <ParticipantTagsEditor
          studyId="study"
          participant={{ participantId: 'p', participantTags: [] } as never}
          onClose={onClose}
        />
      </Provider>,
    );
    await waitFor(() => expect(shownTags()).toEqual(['original']));
    fireEvent.change(screen.getByLabelText('Tags'), { target: { value: '  pending-tag  ' } });
    expect(leaveIsBlocked()).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(confirm).toHaveBeenCalledWith(english.common.leave_unsaved);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Save Tags' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(sent).toEqual([{ participantTags: ['original', 'pending-tag'] }]);
  } finally {
    if (savedConfirmDescriptor) Object.defineProperty(window, 'confirm', savedConfirmDescriptor);
    else Reflect.deleteProperty(window, 'confirm');
    store.dispatch(studyOperationsApi.util.resetApiState());
  }
});
