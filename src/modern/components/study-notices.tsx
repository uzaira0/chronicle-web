import { AlertTriangle, Archive, CircleAlert } from 'lucide-react';
import { useId } from 'react';
import { Link } from 'react-router';
import { diagnosticReasonLabel } from '@/components/android-diagnostics-panel';
import { Button } from '@/components/ui/button';
import { STUDY_LIFECYCLE_STATUS } from '@/generated/chronicle-contracts';
import { useTranslator } from '@/i18n';
import { formatDisplayDateTime, studyNow } from '@/lib/format';
import { PARTIAL_STUDY_CONFIGURATION_ERROR } from '@/lib/study-navigation';
import { type StudySaveStep, studySaveStepList } from '@/lib/study-save';
import { type StudyLifecycleStatus, useGetAndroidQuarantinedRowsQuery } from '@/state/study-operations-api';

function LifecycleBanner({ isPending, status }: { isPending: boolean; status: StudyLifecycleStatus | undefined }) {
  const { t } = useTranslator();
  if (status === STUDY_LIFECYCLE_STATUS.ACTIVE) return null;

  // An in-flight refetch also reports an undefined (non-authoritative) status. Staying
  // quiet while the request is still outstanding keeps a routine background refresh from
  // flashing the "status unavailable" alarm; a genuine failure still surfaces below.
  if (status === undefined && isPending) return null;

  if (status === STUDY_LIFECYCLE_STATUS.ARCHIVED) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-warning/50 bg-warning-bg px-4 py-3 text-sm text-warning">
        <Archive className="h-4 w-4 shrink-0" />
        {t('study_layout.banner_archived')}
      </div>
    );
  }

  if (status === STUDY_LIFECYCLE_STATUS.SCHEDULED_FOR_DELETION) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
        <AlertTriangle className="h-4 w-4 shrink-0" />
        {t('study_layout.banner_deletion_requested')}
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2 rounded-lg border border-warning/50 bg-warning-bg px-4 py-3 text-sm text-warning">
      <CircleAlert className="h-4 w-4 shrink-0" />
      {t('study_layout.banner_unavailable')}
    </div>
  );
}

export function StudyNotices({
  isLifecycleFetching,
  status,
  studyDataExpires,
  clockOriginMs,
  actionError,
  createFailedSteps,
}: {
  isLifecycleFetching: boolean;
  status: StudyLifecycleStatus | undefined;
  studyDataExpires: string | undefined;
  clockOriginMs?: number | undefined;
  actionError: string | null;
  createFailedSteps: StudySaveStep[];
}) {
  const { t } = useTranslator();
  return (
    <>
      {/* Lifecycle banner */}
      <LifecycleBanner isPending={isLifecycleFetching} status={status} />
      {studyDataExpires &&
        clockOriginMs !== undefined &&
        Date.parse(studyDataExpires) <= studyNow(clockOriginMs).getTime() && (
          <div
            role="alert"
            className="rounded-lg border border-warning/50 bg-warning-bg px-4 py-3 text-sm text-warning"
          >
            {t('study_layout.banner_retention_ended')}
          </div>
        )}

      {actionError && (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {actionError !== PARTIAL_STUDY_CONFIGURATION_ERROR
            ? actionError
            : createFailedSteps.length > 0
              ? t('study_layout.created_changes_not_saved', { steps: studySaveStepList(createFailedSteps, t) })
              : t('study_layout.partial_configuration_error')}
        </div>
      )}
    </>
  );
}

/** Device and reason entries the dashboard alert lists; the rest are in each participant's Android diagnostics. */
const QUARANTINE_ENTRIES_SHOWN = 5;

/**
 * Devices whose phone set rows aside instead of uploading them (the quarantined diagnostics, such as a sample the
 * server refused), so a refusal shows on the study dashboard without opening each participant's diagnostics.
 */
export function QuarantinedRowsNotice({ studyId }: { studyId: string }) {
  const { t } = useTranslator();
  const titleId = useId();
  const { data } = useGetAndroidQuarantinedRowsQuery(studyId, { skip: !studyId });
  if (!data || data.deviceCount === 0) return null;
  const shown = data.entries.slice(0, QUARANTINE_ENTRIES_SHOWN);
  const listedDevices = new Set(shown.map((entry) => entry.randomDeviceId)).size;
  return (
    <section
      aria-labelledby={titleId}
      className="rounded-lg border border-warning/50 bg-warning-bg px-4 py-3 text-sm text-warning"
      role="alert"
    >
      <h2 className="flex items-center gap-2 font-semibold" id={titleId}>
        <AlertTriangle className="h-4 w-4 shrink-0" />
        {t('study_layout.quarantine_title', { count: data.deviceCount })}
      </h2>
      <p className="mt-1">{t('study_layout.quarantine_body')}</p>
      <ul className="mt-3 space-y-2">
        {shown.map((entry) => (
          <li
            className="rounded-md border border-warning/30 bg-background px-3 py-2 text-foreground"
            key={`${entry.participantId}:${entry.randomDeviceId}:${entry.issueCode}:${entry.captureHoldReason ?? ''}`}
          >
            <p className="font-medium">
              {t('study_layout.quarantine_entry', {
                count: entry.occurrenceCount,
                reason: diagnosticReasonLabel(t, entry),
              })}
            </p>
            <p className="break-all text-muted-foreground">
              {t('study_layout.quarantine_entry_source', {
                device: entry.randomDeviceId,
                latest: formatDisplayDateTime(entry.lastOccurredAt),
                participant: entry.participantId,
              })}
            </p>
          </li>
        ))}
      </ul>
      {(data.entries.length > shown.length || data.deviceCount > listedDevices) && (
        <p className="mt-2">{t('study_layout.quarantine_more')}</p>
      )}
      <Button asChild className="mt-3" size="sm" variant="outline">
        <Link to={`/studies/${encodeURIComponent(studyId)}/participants`}>{t('study_layout.quarantine_open')}</Link>
      </Button>
    </section>
  );
}
