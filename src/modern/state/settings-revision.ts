// Study-settings revision, the optimistic-concurrency token for settings writes.
//
// The server publishes the revision as a strong `ETag` on every settings GET and on every
// settings PATCH response, and rejects a PATCH whose `If-Match` no longer matches with
// HTTP 412 (StudyController, StudySettingsPreconditionFailure). The dashboard remembers
// the last revision it saw per study and sends it back, so a form opened before another
// user's change cannot silently overwrite that change.

const revisions = new Map<string, string>();

/** Treat a strong ETag as opaque, including any coding suffix issued by the proxy. */
export function readStrongRevision(headers?: Headers | null): string | undefined {
  const tag = headers?.get('etag');
  return tag && /^"[^"\s]+"$/.test(tag) ? tag : undefined;
}

/** The participant list carries a JSON number instead of an ETag. Never round a revision. */
export function isStatusRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function statusIfMatch(value: number | undefined): string | undefined {
  return isStatusRevision(value) ? `"${value}"` : undefined;
}

/** A fresh settings snapshot without a strong validator cannot reuse an older revision. */
export function rememberSettingsRevision(studyId: string, headers?: Headers | null): void {
  const etag = readStrongRevision(headers);
  if (etag) revisions.set(studyId, etag);
  else revisions.delete(studyId);
}

/** The revision to send as `If-Match`; undefined when no settings response has been seen. */
export function knownSettingsRevision(studyId: string): string | undefined {
  return revisions.get(studyId);
}

/** Forgets a revision after a 412 so the refetched settings start the chain again. */
export function forgetSettingsRevision(studyId: string): void {
  revisions.delete(studyId);
}

const SETTINGS_CONFLICT_STATUS = 412;
const PRECONDITION_REQUIRED_STATUS = 428;

/** A revision conflict keeps the draft until the researcher explicitly discards it. */
export class StudySettingsConflictError extends Error {
  override name = 'StudySettingsConflictError';
}

export function requireSettingsRevision(revision: string | undefined): string {
  if (!revision) throw new StudySettingsConflictError();
  return revision;
}

export function isSettingsConflict(error: unknown): boolean {
  return (
    error instanceof StudySettingsConflictError ||
    (typeof error === 'object' &&
      error !== null &&
      'status' in error &&
      (error as { status?: unknown }).status === SETTINGS_CONFLICT_STATUS)
  );
}

export function isConditionalWriteFailure(error: unknown): boolean {
  return (
    isSettingsConflict(error) ||
    (typeof error === 'object' && error !== null && 'status' in error && error.status === PRECONDITION_REQUIRED_STATUS)
  );
}
