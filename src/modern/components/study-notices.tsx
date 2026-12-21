import { AlertTriangle, Archive, CalendarClock, CircleAlert, Download, Trash2 } from 'lucide-react';
import type React from 'react';
import { useId } from 'react';
import { Link } from 'react-router';
import { diagnosticReasonLabel } from '@/components/android-diagnostics-panel';
import { Button } from '@/components/ui/button';
import { STUDY_LIFECYCLE_STATUS } from '@/generated/chronicle-contracts';
import { useTranslator } from '@/i18n';
import { formatDisplayDate, formatDisplayDateTime, studyNow } from '@/lib/format';
import { PARTIAL_STUDY_CONFIGURATION_ERROR } from '@/lib/study-navigation';
import { type StudySaveStep, studySaveStepList } from '@/lib/study-save';
import {
  type StudyLifecycleStatus,
  type UploadRefusalEntry,
  useGetAndroidQuarantinedRowsQuery,
  useGetUploadRefusalsQuery,
} from '@/state/study-operations-api';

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

const DAY_MS = 86_400_000;
/** The warning starts this many days before the study data is deleted. */
export const RETENTION_WARNING_DAYS = 30;

export type RetentionNotice =
  | { kind: 'none' }
  | { kind: 'scheduled'; date: string }
  | { kind: 'soon'; date: string; days: number }
  | { kind: 'due'; date: string };

/**
 * What the study page says about the deletion date (limits.studyDataExpires): the date while it is far off, a warning
 * from 30 days before, and after it the banner with Download and Delete Study Data. Ownership never changes.
 */
export function retentionNotice(studyDataExpires: string | undefined, nowMs: number): RetentionNotice {
  if (!studyDataExpires) return { kind: 'none' };
  const expires = Date.parse(studyDataExpires);
  if (Number.isNaN(expires)) return { kind: 'none' };
  if (expires <= nowMs) return { kind: 'due', date: studyDataExpires };
  const days = Math.ceil((expires - nowMs) / DAY_MS);
  return days <= RETENTION_WARNING_DAYS
    ? { kind: 'soon', date: studyDataExpires, days }
    : { kind: 'scheduled', date: studyDataExpires };
}

function RetentionBanner({
  notice,
  onDownload,
  onDelete,
}: {
  notice: RetentionNotice;
  onDownload?: (() => void) | undefined;
  onDelete?: (() => void) | undefined;
}) {
  const { t } = useTranslator();
  if (notice.kind === 'none') return null;
  const date = formatDisplayDate(notice.date);
  if (notice.kind === 'scheduled')
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground" data-retention="scheduled">
        <CalendarClock className="h-4 w-4 shrink-0" />
        {t('retention.deletion_date', { date })}
      </p>
    );
  if (notice.kind === 'soon')
    return (
      <div
        className="flex items-center gap-2 rounded-lg border border-warning/50 bg-warning-bg px-4 py-3 text-sm text-warning"
        data-retention="soon"
        role="status"
      >
        <CalendarClock className="h-4 w-4 shrink-0" />
        {t('retention.deletion_soon', { date, count: notice.days })}
      </div>
    );
  return (
    <div
      className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive"
      data-retention="due"
      role="alert"
    >
      <p className="flex min-w-0 flex-1 basis-60 items-center gap-2">
        <AlertTriangle className="h-4 w-4 shrink-0" />
        {t('retention.deletion_due', { date })}
      </p>
      <div className="flex flex-wrap gap-2">
        {onDownload && (
          <Button onClick={onDownload} size="sm" variant="outline">
            <Download className="mr-1.5 h-4 w-4" />
            {t('retention.download')}
          </Button>
        )}
        {onDelete && (
          <Button onClick={onDelete} size="sm" variant="destructive">
            <Trash2 className="mr-1.5 h-4 w-4" />
            {t('retention.delete')}
          </Button>
        )}
      </div>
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
  onDownload,
  onDelete,
}: {
  isLifecycleFetching: boolean;
  status: StudyLifecycleStatus | undefined;
  studyDataExpires: string | undefined;
  clockOriginMs?: number | undefined;
  actionError: string | null;
  createFailedSteps: StudySaveStep[];
  /** Opens the download of every participant's data (the retention banner's Download). */
  onDownload?: (() => void) | undefined;
  /** Opens the study deletion confirmation (the retention banner's Delete Study Data). */
  onDelete?: (() => void) | undefined;
}) {
  const { t } = useTranslator();
  const notice =
    status === STUDY_LIFECYCLE_STATUS.SCHEDULED_FOR_DELETION
      ? ({ kind: 'none' } as const)
      : retentionNotice(studyDataExpires, studyNow(clockOriginMs).getTime());
  return (
    <>
      {/* Lifecycle banner */}
      <LifecycleBanner isPending={isLifecycleFetching} status={status} />
      <RetentionBanner notice={notice} onDownload={onDownload} onDelete={onDelete} />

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
            <p className="wrap-anywhere text-muted-foreground">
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

/** Device entries each refused-upload notice lists; every entry is on the Compliance page under its participant. */
const REFUSAL_ENTRIES_SHOWN = 5;

/** The update command of the self-host README ("Day-2 operations"). */
const SERVER_UPDATE_COMMAND = './chronicle update';

const REFUSAL_REASONS = new Map([
  ['BODY_UNREADABLE', 'study_layout.refusal_reason_unreadable'],
  ['BAD_REQUEST', 'study_layout.refusal_reason_bad_request'],
]);

const UPLOAD_REFUSAL_POLLING = { pollingInterval: 300_000, skipPollingIfUnfocused: true };

function RefusalEntrySource({ entry }: { entry: UploadRefusalEntry }) {
  const { t } = useTranslator();
  return (
    <p className="wrap-anywhere text-muted-foreground">
      {t('study_layout.refusal_entry_source', {
        device: entry.deviceId,
        latest: formatDisplayDateTime(entry.lastRefusedAt),
        participant: entry.participantId,
      })}
    </p>
  );
}

function RefusalBox({
  body,
  children,
  entries,
  more,
  onCompliancePage,
  studyId,
  title,
}: {
  body: string;
  children?: React.ReactNode;
  entries: React.ReactNode;
  more: boolean;
  onCompliancePage: boolean;
  studyId: string;
  title: string;
}) {
  const { t } = useTranslator();
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      className="rounded-lg border border-warning/50 bg-warning-bg px-4 py-3 text-sm text-warning"
      role="alert"
    >
      <h2 className="flex items-center gap-2 font-semibold" id={titleId}>
        <AlertTriangle className="h-4 w-4 shrink-0" />
        {title}
      </h2>
      <p className="mt-1">{body}</p>
      {children}
      <ul className="mt-3 space-y-2">{entries}</ul>
      {more && (
        <p className="mt-2">{t(onCompliancePage ? 'study_layout.refusal_more_below' : 'study_layout.refusal_more')}</p>
      )}
      {!onCompliancePage && (
        <Button asChild className="mt-3" size="sm" variant="outline">
          <Link to={`/studies/${encodeURIComponent(studyId)}/compliance`}>{t('study_layout.refusal_open')}</Link>
        </Button>
      )}
    </section>
  );
}

/**
 * Uploads this server refused as a whole request, so the study team sees them without waiting for a participant to
 * report missing data: devices whose app needs a newer server release than this one, and uploads the server could
 * not read. A refusal leaves the notice when a later upload from that device is accepted.
 */
export function UploadRefusalNotice({
  onCompliancePage = false,
  studyId,
}: {
  /** On the Compliance page the per-participant rows are below, so the notice links nowhere else. */
  onCompliancePage?: boolean;
  studyId: string;
}) {
  const { t } = useTranslator();
  const { data } = useGetUploadRefusalsQuery(studyId, { ...UPLOAD_REFUSAL_POLLING, skip: !studyId });
  if (!data || (data.serverUpdateDevices === 0 && data.refusedDevices === 0)) return null;
  const unknown = t('study_layout.refusal_unknown');
  const updates = data.entries.filter((entry) => entry.kind === 'SERVER_UPDATE_REQUIRED');
  const refused = data.entries.filter((entry) => entry.kind === 'UPLOAD_REQUEST_REFUSED');
  const entryClass = 'rounded-md border border-warning/30 bg-background px-3 py-2 text-foreground';
  const listedDevices = (entries: UploadRefusalEntry[]) =>
    new Set(entries.map((entry) => `${entry.participantId}:${entry.deviceId}`)).size;
  const shownUpdates = updates.slice(0, REFUSAL_ENTRIES_SHOWN);
  const shownRefused = refused.slice(0, REFUSAL_ENTRIES_SHOWN);
  return (
    <>
      {data.serverUpdateDevices > 0 && (
        <RefusalBox
          body={t('study_layout.refusal_update_body', { current: data.serverRelease ?? unknown })}
          entries={shownUpdates.map((entry) => (
            <li className={entryClass} key={`${entry.participantId}:${entry.deviceId}`}>
              <p className="font-medium">
                {t('study_layout.refusal_update_entry', {
                  build: entry.appBuild ?? unknown,
                  required: entry.minServerRelease ?? unknown,
                })}
              </p>
              <RefusalEntrySource entry={entry} />
            </li>
          ))}
          more={updates.length > shownUpdates.length || data.serverUpdateDevices > listedDevices(shownUpdates)}
          onCompliancePage={onCompliancePage}
          studyId={studyId}
          title={t('study_layout.refusal_update_title', {
            count: data.serverUpdateDevices,
            required: data.requiredServerRelease ?? unknown,
          })}
        >
          <p className="mt-2">{t('study_layout.refusal_update_command')}</p>
          <code className="mt-1 block rounded-md bg-background px-3 py-2 font-mono text-foreground" translate="no">
            {SERVER_UPDATE_COMMAND}
          </code>
        </RefusalBox>
      )}
      {data.refusedDevices > 0 && (
        <RefusalBox
          body={t('study_layout.refusal_unread_body')}
          entries={shownRefused.map((entry) => {
            const reason = entry.code ? REFUSAL_REASONS.get(entry.code) : undefined;
            return (
              <li className={entryClass} key={`${entry.participantId}:${entry.deviceId}:${entry.route ?? ''}`}>
                <p className="font-medium">
                  {t('study_layout.refusal_unread_entry', {
                    count: Number(entry.uploads),
                    reason: reason ? t(reason) : (entry.code ?? unknown),
                    route: entry.route ?? unknown,
                  })}
                </p>
                <p className="wrap-anywhere text-muted-foreground">
                  {t('study_layout.refusal_unread_entry_detail', {
                    build: entry.appBuild ?? unknown,
                    errorId: entry.errorId ?? unknown,
                  })}
                </p>
                <RefusalEntrySource entry={entry} />
              </li>
            );
          })}
          more={refused.length > shownRefused.length || data.refusedDevices > listedDevices(shownRefused)}
          onCompliancePage={onCompliancePage}
          studyId={studyId}
          title={t('study_layout.refusal_unread_title', {
            devices: t('study_layout.refusal_devices', { count: data.refusedDevices }),
            since: data.refusedSince ? formatDisplayDateTime(data.refusedSince) : unknown,
            uploads: t('study_layout.refusal_uploads', { count: Number(data.refusedUploads) }),
          })}
        />
      )}
    </>
  );
}
