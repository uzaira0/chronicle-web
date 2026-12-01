import { useCallback, useEffect, useState } from 'react';

import {
  adoptParticipantSessionContext,
  getParticipantCsrfToken,
  ParticipantAccessError,
  readParticipantSessionContext,
  recoverParticipantSessionContext,
} from '@/lib/participant-access';
import { useConfirmLeave } from '@/lib/use-confirm-leave';

/** Well inside the server's 30-minute idle timeout. */
export const PARTICIPANT_KEEP_ALIVE_MS = 5 * 60_000;

const FORM_SCOPE_FIELDS = ['studyId', 'participantId', 'formKind', 'resourceId', 'logicalDate'] as const;

export type ParticipantKeepAliveStatus = 'active' | 'checking' | 'expired' | 'idle' | 'unavailable';

/**
 * Refreshes this tab's own session. A form read would fall back to the browser's newest session, which this
 * tab's submits (signed with its own CSRF token) cannot use; session recovery with the tab's token cannot.
 */
export async function keepParticipantSessionAlive(
  stillWanted: () => boolean = () => true,
): Promise<Exclude<ParticipantKeepAliveStatus, 'checking' | 'idle'>> {
  const context = readParticipantSessionContext();
  const csrfToken = getParticipantCsrfToken();
  if (!context || !csrfToken) return 'expired';
  try {
    if (await recoverParticipantSessionContext(csrfToken)) return 'active';
    // The expired banner asks the participant to reopen their link; a session for this same form takes over.
    const reopened = await recoverParticipantSessionContext();
    if (!reopened || FORM_SCOPE_FIELDS.some((field) => (reopened[field] ?? null) !== (context[field] ?? null)))
      return 'expired';
    // A late answer never replaces a session this tab took up while the request ran (another form opened here).
    if (!stillWanted() || JSON.stringify(readParticipantSessionContext()) !== JSON.stringify(context))
      return 'unavailable';
    adoptParticipantSessionContext(reopened);
    return 'active';
  } catch (error) {
    return error instanceof ParticipantAccessError ? 'expired' : 'unavailable';
  }
}

/**
 * While a participant form holds answers that are not yet submitted: ask before a reload or
 * navigation (answers live only in memory, never browser storage), and keep the form session
 * from idling out while the participant is still answering without making server requests.
 */
export function useUnsavedParticipantAnswers(unsaved: boolean): {
  retry: () => void;
  status: ParticipantKeepAliveStatus;
} {
  const [status, setStatus] = useState<ParticipantKeepAliveStatus>('idle');
  const [retryCount, setRetryCount] = useState(0);
  const retry = useCallback(() => setRetryCount((count) => count + 1), []);
  useConfirmLeave(unsaved);

  useEffect(() => {
    if (!unsaved) {
      setStatus('idle');
      return;
    }
    let cancelled = false;
    let checking = false;
    const checkSession = async () => {
      if (checking) return;
      checking = true;
      setStatus((previous) => (previous === 'idle' || retryCount > 0 ? 'checking' : previous));
      const next = await keepParticipantSessionAlive(() => !cancelled);
      checking = false;
      if (!cancelled) setStatus(next);
    };
    // Refresh now too: the last request may already be most of an idle period ago.
    void checkSession();
    const keepAlive = window.setInterval(() => void checkSession(), PARTICIPANT_KEEP_ALIVE_MS);
    return () => {
      cancelled = true;
      window.clearInterval(keepAlive);
    };
  }, [retryCount, unsaved]);

  return { retry, status };
}
