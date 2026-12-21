import { LoaderCircle } from 'lucide-react';
import { type FormEvent, useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useTranslator } from '@/i18n';
import { getErrorMessage } from '@/lib/errors';
import { formatDisplayDate, formatDisplayDateTime, localDay } from '@/lib/format';
import { useConfirmLeave, useEditorDismissal } from '@/lib/use-confirm-leave';
import {
  type StudyTeamNote,
  type StudyTeamNoteRequest,
  useCreateStudyTeamNoteMutation,
  useDeleteStudyTeamNoteMutation,
  useGetStudyApiKeyScopesQuery,
  useGetStudyTeamNotesQuery,
  useUpdateStudyTeamNoteMutation,
} from '@/state/study-operations-api';

/** The server's bound on a note (StudyTeamNoteRequest.note, x-maxLengthUtf16): UTF-16 code units, as `length` counts. */
export const STUDY_TEAM_NOTE_MAX_LENGTH = 20_000;

type Problem = 'day_required' | 'note_required' | 'note_too_long';

/** What is wrong with a draft before it is sent, or null when the server would accept it. */
export function noteProblem(draft: StudyTeamNoteRequest): Problem | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.refersTo)) return 'day_required';
  if (!draft.note.trim()) return 'note_required';
  if (draft.note.length > STUDY_TEAM_NOTE_MAX_LENGTH) return 'note_too_long';
  return null;
}

/** A refused read or write: the legacy storage layout answers 501, which is a server state, not a failure to retry. */
function isLegacyServer(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'status' in error && error.status === 501;
}

type NoteFormProps = {
  busy: boolean;
  error: string | null;
  initial: StudyTeamNoteRequest;
  onCancel?: () => void;
  onDirty: (dirty: boolean) => void;
  onSubmit: (draft: StudyTeamNoteRequest) => Promise<boolean>;
  submitLabel: string;
};

/** The day and text of one note, for a new note or an edit. */
function NoteForm({ busy, error, initial, onCancel, onDirty, onSubmit, submitLabel }: NoteFormProps) {
  const { t } = useTranslator();
  const id = useId();
  const [draft, setDraft] = useState(initial);
  const [problem, setProblem] = useState<Problem | null>(null);
  const change = (next: StudyTeamNoteRequest) => {
    setDraft(next);
    setProblem(null);
    onDirty(next.note !== initial.note || next.refersTo !== initial.refersTo);
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const found = noteProblem(draft);
    setProblem(found);
    if (found) return;
    if (await onSubmit({ note: draft.note, refersTo: draft.refersTo })) setDraft(initial);
  };
  const message = problem ? t(`team_notes.${problem}`) : error;
  return (
    <form className="space-y-3" noValidate onSubmit={(event) => void submit(event)}>
      <fieldset className="min-w-0 space-y-3" disabled={busy}>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-day`}>{t('team_notes.day_label')}</Label>
          <Input
            id={`${id}-day`}
            name="refersTo"
            onChange={(event) => change({ ...draft, refersTo: event.target.value })}
            type="date"
            value={draft.refersTo}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-note`}>{t('team_notes.note_label')}</Label>
          <Textarea
            id={`${id}-note`}
            name="note"
            onChange={(event) => change({ ...draft, note: event.target.value })}
            placeholder={t('team_notes.note_placeholder')}
            value={draft.note}
          />
        </div>
      </fieldset>
      {message && (
        <p className="text-sm text-destructive" role="alert">
          {message}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-3">
        {onCancel && (
          <Button disabled={busy} onClick={onCancel} type="button" variant="ghost">
            {t('common.cancel')}
          </Button>
        )}
        <Button disabled={busy} type="submit">
          {busy && <LoaderCircle className="mr-1.5 h-4 w-4 animate-spin" />}
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

type NoteItemProps = {
  canWrite: boolean;
  editing: boolean;
  note: StudyTeamNote;
  onDirty: (dirty: boolean) => void;
  onEdit: (editing: boolean) => void;
  participantId: string;
  studyId: string;
};

function NoteItem({ canWrite, editing, note, onDirty, onEdit, participantId, studyId }: NoteItemProps) {
  const { t } = useTranslator();
  const [updateNote, { isLoading: saving }] = useUpdateStudyTeamNoteMutation();
  const [deleteNote, { isLoading: deleting }] = useDeleteStudyTeamNoteMutation();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const day = formatDisplayDate(note.refersTo);

  const save = async (draft: StudyTeamNoteRequest) => {
    setError(null);
    try {
      await updateNote({ note: draft, noteId: note.noteId, participantId, studyId }).unwrap();
      onDirty(false);
      onEdit(false);
      return true;
    } catch (err) {
      setError(getErrorMessage(err, t('team_notes.save_failed')));
      return false;
    }
  };
  const remove = async () => {
    setError(null);
    try {
      await deleteNote({ noteId: note.noteId, participantId, studyId }).unwrap();
    } catch (err) {
      setError(getErrorMessage(err, t('team_notes.delete_failed')));
    }
  };

  return (
    <li className="space-y-2 rounded-lg border border-border p-4" data-study-team-note={note.noteId}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold text-foreground">{day}</h3>
        {canWrite && !editing && !confirming && (
          <div className="flex gap-2">
            <Button
              aria-label={t('team_notes.edit_aria', { day })}
              onClick={() => onEdit(true)}
              size="sm"
              variant="outline"
            >
              {t('team_notes.edit')}
            </Button>
            <Button
              aria-label={t('team_notes.delete_aria', { day })}
              onClick={() => setConfirming(true)}
              size="sm"
              variant="outline"
            >
              {t('team_notes.delete')}
            </Button>
          </div>
        )}
      </div>
      {editing ? (
        <NoteForm
          busy={saving}
          error={error}
          initial={{ note: note.note, refersTo: note.refersTo }}
          onCancel={() => {
            onDirty(false);
            onEdit(false);
          }}
          onDirty={onDirty}
          onSubmit={save}
          submitLabel={t('team_notes.save')}
        />
      ) : (
        <>
          <p className="whitespace-pre-wrap break-words text-sm text-foreground">{note.note}</p>
          <p className="text-xs text-muted-foreground">
            {t('team_notes.written', { when: formatDisplayDateTime(note.writtenAt), who: note.writtenBy })}
            {note.editedAt && note.editedBy && (
              <>
                <br />
                {t('team_notes.edited', { when: formatDisplayDateTime(note.editedAt), who: note.editedBy })}
              </>
            )}
          </p>
        </>
      )}
      {confirming && (
        <div className="space-y-3 rounded-lg bg-muted p-3">
          <p className="text-sm text-foreground">{t('team_notes.delete_confirm')}</p>
          <div className="flex flex-wrap justify-end gap-3">
            <Button disabled={deleting} onClick={() => setConfirming(false)} size="sm" variant="ghost">
              {t('common.cancel')}
            </Button>
            <Button disabled={deleting} onClick={() => void remove()} size="sm" variant="destructive">
              {deleting && <LoaderCircle className="mr-1.5 h-4 w-4 animate-spin" />}
              {t('team_notes.confirm_delete')}
            </Button>
          </div>
        </div>
      )}
      {error && !editing && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
    </li>
  );
}

type StudyTeamNotesDialogProps = {
  onClose: () => void;
  participantId: string;
  studyId: string;
};

/**
 * The study team's dated notes about one participant: read with READ on the study, added, edited and deleted with
 * WRITE. The newest day is listed first. They are the rows of the Study Team Notes download.
 */
export function StudyTeamNotesDialog({ onClose, participantId, studyId }: StudyTeamNotesDialogProps) {
  const { t } = useTranslator();
  const notesQuery = useGetStudyTeamNotesQuery({ participantId, studyId });
  const { currentData: scopes } = useGetStudyApiKeyScopesQuery(studyId);
  const canWrite = scopes?.includes('WRITE') === true || scopes?.includes('ADMIN') === true;
  const [createNote, { isLoading: creating }] = useCreateStudyTeamNoteMutation();
  const [createError, setCreateError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [dirty, setDirty] = useState<Record<string, boolean>>({});
  useConfirmLeave(Object.values(dirty).some(Boolean));
  const dismiss = useEditorDismissal(creating, onClose);
  const markDirty = (key: string) => (value: boolean) => setDirty((current) => ({ ...current, [key]: value }));
  const legacy = isLegacyServer(notesQuery.error);
  const notes = [...(notesQuery.data ?? [])].sort(
    (left, right) => right.refersTo.localeCompare(left.refersTo) || right.writtenAt.localeCompare(left.writtenAt),
  );

  const add = async (draft: StudyTeamNoteRequest) => {
    setCreateError(null);
    try {
      await createNote({ note: draft, participantId, studyId }).unwrap();
      markDirty('new')(false);
      return true;
    } catch (err) {
      setCreateError(isLegacyServer(err) ? t('team_notes.legacy') : getErrorMessage(err, t('team_notes.save_failed')));
      return false;
    }
  };

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
      open
    >
      <DialogContent className="w-11/12 max-w-lg">
        <DialogTitle>{t('team_notes.title')}</DialogTitle>
        <DialogDescription>{t('team_notes.description', { id: participantId })}</DialogDescription>
        <div className="mt-4 space-y-5">
          {legacy ? (
            <p className="text-sm text-muted-foreground">{t('team_notes.legacy')}</p>
          ) : (
            <>
              {canWrite ? (
                <NoteForm
                  busy={creating}
                  error={createError}
                  initial={{ note: '', refersTo: localDay(new Date()) }}
                  onDirty={markDirty('new')}
                  onSubmit={add}
                  submitLabel={t('team_notes.add')}
                />
              ) : (
                <p className="text-sm text-muted-foreground">{t('team_notes.read_only')}</p>
              )}
              {notesQuery.isLoading && (
                <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
                  <LoaderCircle className="h-4 w-4 animate-spin" />
                  {t('team_notes.loading')}
                </p>
              )}
              {notesQuery.isError && (
                <div className="space-y-3">
                  <p className="text-sm text-destructive" role="alert">
                    {getErrorMessage(notesQuery.error, t('team_notes.load_failed'))}
                  </p>
                  <Button onClick={() => void notesQuery.refetch()} size="sm" variant="outline">
                    {t('common.try_again')}
                  </Button>
                </div>
              )}
              {notesQuery.isSuccess && notes.length === 0 && (
                <p className="text-sm text-muted-foreground">{t('team_notes.empty')}</p>
              )}
              {notes.length > 0 && (
                <ul aria-label={t('team_notes.list_label')} className="space-y-3">
                  {notes.map((note) => (
                    <NoteItem
                      canWrite={canWrite}
                      editing={editingId === note.noteId}
                      key={note.noteId}
                      note={note}
                      onDirty={markDirty(note.noteId)}
                      onEdit={(editing) => setEditingId(editing ? note.noteId : null)}
                      participantId={participantId}
                      studyId={studyId}
                    />
                  ))}
                </ul>
              )}
            </>
          )}
          <div className="flex justify-end border-t border-border pt-4">
            <Button disabled={creating} onClick={dismiss} variant="outline">
              {t('common.close')}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
