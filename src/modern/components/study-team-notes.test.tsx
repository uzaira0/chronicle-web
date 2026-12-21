import { afterEach, describe, expect, test } from 'bun:test';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Provider } from 'react-redux';
import { LanguageProvider } from '@/i18n';
import english from '@/i18n/en/translation.json';
import { formatDisplayDate } from '@/lib/format';
import type { StudyTeamNote } from '@/state/study-operations-api';
import { installRelativeRequest, routeFetch } from '@/test/http-fixtures';
import { createApiStore } from '@/test/study-operations-store';
import { noteProblem, STUDY_TEAM_NOTE_MAX_LENGTH, StudyTeamNotesDialog } from './study-team-notes';

const NOTES = '/chronicle/api/web/study/study/participant/P-001/notes';
const savedFetch = globalThis.fetch;
let restoreRequest = () => {};
afterEach(() => {
  cleanup();
  globalThis.fetch = savedFetch;
  restoreRequest();
});

const note = (noteId: string, refersTo: string, text: string, edited = false): StudyTeamNote => ({
  editedAt: edited ? '2026-12-03T10:00:00Z' : null,
  editedBy: edited ? 'coordinator@example.org' : null,
  note: text,
  noteId,
  participantId: 'P-001',
  refersTo,
  writtenAt: `${refersTo}T09:00:00Z`,
  writtenBy: 'ra@example.org',
});

function renderDialog(routes: Parameters<typeof routeFetch>[0], write = true) {
  restoreRequest = installRelativeRequest();
  globalThis.fetch = routeFetch({
    'POST /chronicle/api/web/authorizations': () => Response.json([{ permissions: { READ: true, WRITE: write } }]),
    ...routes,
  });
  render(
    <Provider store={createApiStore()}>
      <LanguageProvider initialSearch="">
        <StudyTeamNotesDialog onClose={() => {}} participantId="P-001" studyId="study" />
      </LanguageProvider>
    </Provider>,
  );
}

const listedDays = () =>
  within(screen.getByRole('list', { name: english.team_notes.list_label }))
    .getAllByRole('heading', { level: 3 })
    .map((heading) => heading.textContent);

describe('StudyTeamNotesDialog', () => {
  test('lists the dated notes newest day first, with who wrote and who edited each', async () => {
    renderDialog({
      [`GET ${NOTES}`]: () =>
        Response.json([note('n1', '2026-12-01', 'Phone was off'), note('n2', '2026-12-03', 'Travelling', true)]),
    });
    await waitFor(() =>
      expect(listedDays()).toEqual([formatDisplayDate('2026-12-03'), formatDisplayDate('2026-12-01')]),
    );
    expect(screen.getByText('Travelling')).toBeTruthy();
    expect(screen.getByText(/Edited by coordinator@example\.org/)).toBeTruthy();
    expect(screen.getAllByText(/Written by ra@example\.org/)).toHaveLength(2);
  });

  test('without write access the notes are read only: no form, no Edit or Delete', async () => {
    renderDialog({ [`GET ${NOTES}`]: () => Response.json([note('n1', '2026-12-01', 'Phone was off')]) }, false);
    await screen.findByText('Phone was off');
    await screen.findByText(english.team_notes.read_only);
    expect(screen.queryByRole('button', { name: english.team_notes.add })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Edit the Note/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Delete the Note/ })).toBeNull();
  });

  test('adds a note for the chosen day, refusing an empty one before any request', async () => {
    const stored: StudyTeamNote[] = [];
    const sent: unknown[] = [];
    renderDialog({
      [`GET ${NOTES}`]: () => Response.json(stored),
      [`POST ${NOTES}`]: async (request) => {
        const body = (await request.json()) as { note: string; refersTo: string };
        sent.push(body);
        stored.push(note('n9', body.refersTo, body.note));
        return Response.json(stored.at(-1));
      },
    });
    await screen.findByText(english.team_notes.empty);
    fireEvent.click(await screen.findByRole('button', { name: english.team_notes.add }));
    expect(screen.getByRole('alert').textContent).toBe(english.team_notes.note_required);
    expect(sent).toEqual([]);

    fireEvent.change(screen.getByLabelText(english.team_notes.day_label), { target: { value: '2026-12-02' } });
    fireEvent.change(screen.getByLabelText(english.team_notes.note_label), { target: { value: 'Asked to pause' } });
    fireEvent.click(screen.getByRole('button', { name: english.team_notes.add }));
    await screen.findByText('Asked to pause');
    expect(sent).toEqual([{ note: 'Asked to pause', refersTo: '2026-12-02' }]);
    // The form is empty again for the next note.
    expect(screen.getByLabelText<HTMLTextAreaElement>(english.team_notes.note_label).value).toBe('');
  });

  test('edits a note in place and deletes one only after the confirmation', async () => {
    let stored = [note('n1', '2026-12-01', 'Phone was off')];
    const writes: string[] = [];
    renderDialog({
      [`GET ${NOTES}`]: () => Response.json(stored),
      [`PUT ${NOTES}/n1`]: async (request) => {
        const body = (await request.json()) as { note: string; refersTo: string };
        writes.push(`PUT ${body.refersTo} ${body.note}`);
        stored = [note('n1', body.refersTo, body.note, true)];
        return Response.json(stored[0]);
      },
      [`DELETE ${NOTES}/n1`]: () => {
        writes.push('DELETE');
        stored = [];
        return new Response(null, { status: 200 });
      },
    });
    const day = formatDisplayDate('2026-12-01');
    fireEvent.click(await screen.findByRole('button', { name: `Edit the Note for ${day}` }));
    const item = screen.getByRole('listitem');
    fireEvent.change(within(item).getByLabelText(english.team_notes.note_label), {
      target: { value: 'Phone was off all weekend' },
    });
    fireEvent.click(within(item).getByRole('button', { name: english.team_notes.save }));
    await screen.findByText('Phone was off all weekend');
    expect(writes).toEqual(['PUT 2026-12-01 Phone was off all weekend']);

    fireEvent.click(screen.getByRole('button', { name: `Delete the Note for ${day}` }));
    expect(writes).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: english.team_notes.confirm_delete }));
    await screen.findByText(english.team_notes.empty);
    expect(writes).toEqual(['PUT 2026-12-01 Phone was off all weekend', 'DELETE']);
  });

  test('a server on the legacy storage layout says it keeps no notes yet and offers no form', async () => {
    renderDialog({ [`GET ${NOTES}`]: () => Response.json({}, { status: 501 }) });
    await screen.findByText(english.team_notes.legacy);
    expect(screen.queryByRole('button', { name: english.team_notes.add })).toBeNull();
  });
});

test('a draft needs a day and text within the server bound', () => {
  expect(noteProblem({ note: 'x', refersTo: '' })).toBe('day_required');
  expect(noteProblem({ note: '  ', refersTo: '2026-12-01' })).toBe('note_required');
  expect(noteProblem({ note: 'x'.repeat(STUDY_TEAM_NOTE_MAX_LENGTH + 1), refersTo: '2026-12-01' })).toBe(
    'note_too_long',
  );
  expect(noteProblem({ note: 'x'.repeat(STUDY_TEAM_NOTE_MAX_LENGTH), refersTo: '2026-12-01' })).toBeNull();
});
