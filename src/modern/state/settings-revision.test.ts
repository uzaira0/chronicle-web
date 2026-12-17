import { describe, expect, it } from 'bun:test';

import {
  forgetSettingsRevision,
  isConditionalWriteFailure,
  isSettingsConflict,
  knownSettingsRevision,
  readStrongRevision,
  rememberSettingsRevision,
  StudySettingsConflictError,
  statusIfMatch,
} from './settings-revision';

describe('settings revision', () => {
  it('recognises the save pipeline conflict through the same predicate as HTTP conflicts', () => {
    const error = new StudySettingsConflictError('revision unavailable');
    expect(isSettingsConflict(error)).toBe(true);
    expect(isConditionalWriteFailure(error)).toBe(true);
  });
  it('remembers the ETag of the last settings response per study', () => {
    rememberSettingsRevision('s1', new Headers({ etag: '"7"' }));
    rememberSettingsRevision('s2', new Headers({ etag: '"3"' }));
    expect(knownSettingsRevision('s1')).toBe('"7"');
    expect(knownSettingsRevision('s2')).toBe('"3"');
  });

  it('preserves strong tags verbatim and refuses weak, wildcard, multiple and bare revisions', () => {
    for (const tag of ['"113"', '"113-gzip"', `"${'a'.repeat(64)}-gzip"`]) {
      expect(readStrongRevision(new Headers({ etag: tag }))).toBe(tag);
    }
    for (const tag of ['W/"113"', '*', '113', '"113", "114"', '']) {
      expect(readStrongRevision(new Headers({ etag: tag }))).toBeUndefined();
    }
  });

  it('quotes only observed, exactly representable participant revisions', () => {
    expect(statusIfMatch(0)).toBe('"0"');
    for (const value of [undefined, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(statusIfMatch(value)).toBeUndefined();
    }
  });

  it('discards a previous revision when the next snapshot carries none', () => {
    rememberSettingsRevision('s3', new Headers({ etag: '"1"' }));
    rememberSettingsRevision('s3', new Headers());
    rememberSettingsRevision('s3', null);
    expect(knownSettingsRevision('s3')).toBeUndefined();
  });

  it('forgets a revision after a conflict', () => {
    rememberSettingsRevision('s4', new Headers({ etag: '"9"' }));
    forgetSettingsRevision('s4');
    expect(knownSettingsRevision('s4')).toBeUndefined();
  });

  it('recognises a 412 from RTK Query and nothing else', () => {
    expect(isSettingsConflict({ status: 412, data: {} })).toBe(true);
    expect(isSettingsConflict({ status: 409 })).toBe(false);
    expect(isSettingsConflict(new Error('x'))).toBe(false);
    expect(isSettingsConflict(null)).toBe(false);
  });

  it.each([412, 428])('recognises conditional-write status %i', (status) => {
    expect(isConditionalWriteFailure({ status })).toBe(true);
  });

  it.each([null, undefined, {}, { status: 409 }, { status: '412' }])(
    'rejects other conditional-write failures: %j',
    (error) => {
      expect(isConditionalWriteFailure(error)).toBe(false);
    },
  );
});
