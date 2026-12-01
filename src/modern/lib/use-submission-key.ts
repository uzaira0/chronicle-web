import { useCallback } from 'react';

const SUBMISSION_PREFIX = 'chronicle.participant.submission.';

function submissionStorageKey(resource: readonly string[]): string {
  return SUBMISSION_PREFIX + JSON.stringify(resource);
}

/** Only keys for the exact form scope and a final ISO day can identify a pending dated submission. */
export function pendingSubmissionDays(scope: readonly string[]): string[] {
  const prefix = `${SUBMISSION_PREFIX}${JSON.stringify(scope).slice(0, -1)},`;
  const days: string[] = [];
  const storage = window.sessionStorage;
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (!key?.startsWith(prefix)) continue;
    const day = /^"(\d{4}-\d{2}-\d{2})"\]$/.exec(key.slice(prefix.length))?.[1];
    if (day) days.push(day);
  }
  return days.sort().reverse();
}

export function forgetSubmissionKey(resource: readonly string[]): void {
  window.sessionStorage.removeItem(submissionStorageKey(resource));
}

/**
 * Keep one Idempotency-Key per form resource until success is acknowledged, including reloads.
 * A changed retry conflicts with the committed receipt instead of storing a second submission.
 * Store only the key, never the answers. `rotateKey` after a successful response.
 */
export function useSubmissionKey(resource: readonly string[]) {
  const storageKey = submissionStorageKey(resource);
  const currentKey = useCallback(() => {
    const key = window.sessionStorage.getItem(storageKey) ?? crypto.randomUUID();
    window.sessionStorage.setItem(storageKey, key);
    return key;
  }, [storageKey]);
  const rotateKey = useCallback(() => {
    window.sessionStorage.removeItem(storageKey);
  }, [storageKey]);
  return { currentKey, rotateKey };
}
