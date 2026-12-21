import {
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Download,
  Edit3,
  Info,
  LoaderCircle,
  MoreHorizontal,
  NotebookPen,
  QrCode,
  RefreshCw,
  Search,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { Fragment, memo, useCallback, useDeferredValue, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { AndroidDiagnosticsPanel } from '@/components/android-diagnostics-panel';
import { CancelPendingEnrollmentButton } from '@/components/cancel-pending-enrollment-button';
import { ChangeEnrollmentModal } from '@/components/change-enrollment-modal';
import { AcknowledgmentsCard } from '@/components/collection-acknowledgments-card';
import { DeletionStatusCard } from '@/components/deletion-status-card';
import { DownloadParticipantDataModal } from '@/components/download-participant-data-modal';
import { MissingStudyIdPanel } from '@/components/missing-study-id-panel';
import { ParticipantActivityCell } from '@/components/participant-activity-cell';
import { ParticipantInfoModal } from '@/components/participant-info-modal';
import { ParticipantProcessingDialog } from '@/components/participant-processing-dialog';
import { ParticipantTagsEditor } from '@/components/participant-tags-editor';
import { QrEnrollmentModal } from '@/components/qr-enrollment-modal';
import { SectionHeader } from '@/components/section-header';
import { SortableTableHead } from '@/components/sortable-table-head';
import { StatePanel, TableSkeleton } from '@/components/state-panel';
import { StudyTeamNotesDialog } from '@/components/study-team-notes';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { PARTICIPATION_STATUS } from '@/generated/chronicle-contracts';
import { platformName, sourceNames, statusLabel, translateCatalog, useTranslator } from '@/i18n';
import { getErrorMessage, isAlreadyRegisteredError } from '@/lib/errors';
import { formatDisplayDateTime, parseDisplayDate } from '@/lib/format';
import { PARTICIPANT_ID_RULE } from '@/lib/participant-links';
import { canChangeEnrollment, canChangeProcessing, getStatusVariant } from '@/lib/participant-status';
import { ANDROID_SENSOR_TYPES, collectionSourceEnabled, OFFERED_ANDROID_SOURCES } from '@/lib/study-constants';
import { useListSearchParams, useSearchParamsUpdate } from '@/lib/use-list-search-params';
import { isStatusRevision } from '@/state/settings-revision';
import {
  type CollectionAcknowledgmentEntry,
  type DataDeletionOperation,
  EMPTY_PARTICIPANT_MAP,
  type IosUploadStatus,
  type Participant,
  type ParticipantConsentState,
  type ParticipantStats,
  type StudyDeviceInstance,
  type StudySensorAvailability,
  useDeleteStudyParticipantsMutation,
  useGetIosUploadStatusQuery,
  useGetParticipantStatsQuery,
  useGetPendingEnrollmentsQuery,
  useGetStudyApiKeyScopesQuery,
  useGetStudyCollectionAcknowledgmentsQuery,
  useGetStudyDataCollectionSettingQuery,
  useGetStudyDeletionsQuery,
  useGetStudyDevicesQuery,
  useGetStudyLimitsQuery,
  useGetStudyParticipantsQuery,
  useGetStudySensorAvailabilityQuery,
  useGetStudySummaryQuery,
  useGetUploadRefusalsQuery,
  useRegisterParticipantMutation,
} from '@/state/study-operations-api';

const PARTICIPANT_PAGE_SIZE = 100;

type ModalState =
  | { type: 'none' }
  | { type: 'qr'; participantId?: string }
  | { type: 'info'; participant: Participant }
  | { type: 'enrollment'; participant: Participant }
  | { type: 'tags'; participant: Participant }
  | { type: 'team_notes'; participant: Participant }
  | { type: 'processing'; participant: Participant }
  | { type: 'download'; participantIds: string[] }
  | { type: 'delete-confirm'; participantIds: string[] };

// Stable empty array — avoids creating new references on every render for React.memo
const EMPTY_ARRAY: never[] = [];

/** Never-reported sorts alongside longest-idle rather than being stranded at one end. */
function compareActivity(left: number | null, right: number | null, direction: number) {
  if (left === null && right === null) return 0;
  if (left === null) return -direction;
  if (right === null) return direction;
  return direction * (left - right);
}

/**
 * Individual participant row component, memoized to prevent O(N) re-renders
 * of the entire participant list when a single row's state (expansion/selection) changes.
 */
type ParticipantRowProps = {
  pendingEnrollment?: boolean;
  clockOriginMs?: number | undefined;
  colCount: number;
  handleSingleDelete: (id: string) => void;
  /** Only an owner of the study may delete a participant; the action is hidden from everyone else. */
  canDelete: boolean;
  hasTud: boolean;
  isExpanded: boolean;
  isSelected: boolean;
  participant: Participant;
  studyId: string;
  participantAcknowledgments: CollectionAcknowledgmentEntry[];
  participantDevices: StudyDeviceInstance[];
  participantSensors: StudySensorAvailability[];
  iosUploadStatus?: IosUploadStatus | undefined;
  ps?: ParticipantStats | undefined;
  selectedAndroidSensors: string[];
  hardwareSensorsEnabled: boolean;
  /** Open refused-upload alerts of this participant's devices (the study's upload refusals). */
  needsServerUpdate?: boolean;
  uploadsRefused?: boolean;
  setModal: (state: ModalState) => void;
  toggleExpanded: (id: string) => void;
  toggleSelected: (id: string) => void;
};

type DeviceInstanceTypeSummary = {
  instanceCount: number;
  label: string;
};

type DeviceInstanceSummary = {
  byType: DeviceInstanceTypeSummary[];
  totalInstances: number;
};

function summarizeDeviceInstances(
  devices: StudyDeviceInstance[],
  labelOf: (deviceType: StudyDeviceInstance['deviceType']) => string,
): DeviceInstanceSummary {
  const byLabel = new Map<string, DeviceInstanceTypeSummary>();

  for (const device of devices) {
    const label = labelOf(device.deviceType);
    const existing = byLabel.get(label) ?? { instanceCount: 0, label };
    existing.instanceCount += 1;
    byLabel.set(label, existing);
  }

  return { byType: [...byLabel.values()], totalInstances: devices.length };
}

type SensorProfile = { available: string[]; count: number };
type SensorDeviceReport = { available: string[]; sourceRandomDeviceId: string };
type SensorBuckets = {
  available: string[];
  consented: string[];
  notConsented: string[];
  unavailable: string[];
};

const SENSOR_LABELS = new Map<string, string>(
  ANDROID_SENSOR_TYPES.flatMap(({ label, value }) => [
    [value, label],
    [value.toLowerCase(), label],
    [label, label],
  ]),
);

function formatSensorLabel(sensor: string) {
  return (
    SENSOR_LABELS.get(sensor) ??
    sensor
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/[_-]+/g, ' ')
      .replace(/\b\w/g, (char) => char.toUpperCase())
  );
}

// Sensor availability is a pure hardware-capability report (SensorManager
// getDefaultSensor over the full sensor catalog), independent of which sensors
// the study toggled or what the participant consented to. Dedupe identical
// capability profiles and sort the list so re-enrollments of the same hardware
// render as one stable, ordered block instead of repeated, shuffled lists. The
// report lists only the sensors the device has; a type missing from it is one the
// device lacks.
function dedupeSensorProfiles(rows: StudySensorAvailability[]): SensorProfile[] {
  const byProfile = new Map<string, SensorProfile>();
  for (const row of rows) {
    const available = [...row.availableSensors].sort((a, b) => a.localeCompare(b));
    const signature = available.join(',');
    const existing = byProfile.get(signature);
    if (existing) {
      existing.count += 1;
    } else {
      byProfile.set(signature, { available, count: 1 });
    }
  }
  return [...byProfile.values()];
}

function dedupeSensorReports(rows: StudySensorAvailability[]): SensorDeviceReport[] {
  const bySourceDevice = new Map<string, SensorDeviceReport>();
  for (const row of rows) {
    if (bySourceDevice.has(row.randomDeviceId)) continue;
    bySourceDevice.set(row.randomDeviceId, {
      available: [...row.availableSensors].sort((a, b) => a.localeCompare(b)),
      sourceRandomDeviceId: row.randomDeviceId,
    });
  }
  return [...bySourceDevice.values()].sort((a, b) => a.sourceRandomDeviceId.localeCompare(b.sourceRandomDeviceId));
}

function sensorBucketsForReport({
  acknowledgments,
  hardwareSensorsEnabled,
  report,
  selectedAndroidSensors,
}: {
  acknowledgments: CollectionAcknowledgmentEntry[];
  hardwareSensorsEnabled: boolean;
  report: SensorDeviceReport;
  selectedAndroidSensors: string[];
}): SensorBuckets {
  const selectedSensors = new Set(selectedAndroidSensors);
  // The server's current reading of consent rides on the newest decision from this device's platform.
  const latestAndroid = acknowledgments.find((entry) => entry.platform === 'android');
  const buckets: SensorBuckets = {
    available: [],
    consented: [],
    notConsented: [],
    // Only a sensor the study asks for is worth naming as missing from this device.
    unavailable: hardwareSensorsEnabled
      ? selectedAndroidSensors.filter((sensor) => !report.available.includes(sensor))
      : [],
  };

  for (const sensor of report.available) {
    const sourceId = OFFERED_ANDROID_SOURCES.find((source) => source.sensorType === sensor)?.value;
    // Decisions are deltas, newest first, and only Android decisions can be about an Android sensor. An unrelated
    // source toggle leaves this sensor's decision intact.
    const acknowledgment = acknowledgments.find(
      (entry) =>
        entry.trigger === 'WITHDRAWAL' ||
        (entry.platform === 'android' &&
          [...entry.acknowledgedSources, ...(entry.declinedSources ?? []), ...(entry.unavailableSources ?? [])].some(
            (id) => id === sourceId,
          )),
    );
    if (acknowledgment?.unavailableSources?.some((id) => id === sourceId)) {
      if (!buckets.unavailable.includes(sensor)) buckets.unavailable.push(sensor);
    } else if (!hardwareSensorsEnabled || !selectedSensors.has(sensor)) {
      buckets.available.push(sensor);
    } else if (sourceId && latestAndroid?.currentConsentedSources?.includes(sourceId)) {
      buckets.consented.push(sensor);
    } else {
      buckets.notConsented.push(sensor);
    }
  }

  return buckets;
}

function shortRandomDeviceId(sourceRandomDeviceId: string) {
  return sourceRandomDeviceId.length > 12
    ? `${sourceRandomDeviceId.slice(0, 8)}…${sourceRandomDeviceId.slice(-4)}`
    : sourceRandomDeviceId;
}

function formatOptionalDateTime(value?: string | null) {
  return value ? formatDisplayDateTime(value) : '—';
}

function hasIosDevice(devices: StudyDeviceInstance[]) {
  return devices.some((device) => device.deviceType === 'Ios');
}

function StatusMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-border bg-background p-2">
      <p className="text-2xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1 break-words text-sm font-medium">{value}</p>
    </div>
  );
}

function IosUploadStatusPanel({
  participantDevices,
  status,
}: {
  participantDevices: StudyDeviceInstance[];
  status?: IosUploadStatus | undefined;
}) {
  const { t } = useTranslator();
  if (!status && !hasIosDevice(participantDevices)) return null;

  return (
    <div className="space-y-2 rounded-lg border border-border bg-card/70 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          {/* No CSS uppercase: it would print iOS as IOS. */}
          <p className="text-xs font-semibold text-muted-foreground">{t('participants.ios_upload_status')}</p>
          <p className="text-xs text-muted-foreground">{t('participants.ios_upload_note')}</p>
        </div>
        <Badge casing="natural" variant={status?.lastCommittedAt ? 'success' : 'muted'}>
          {status?.lastCommittedAt ? t('participants.receiving_data') : t('participants.no_committed_ios')}
        </Badge>
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        <StatusMetric label={t('participants.committed_rows')} value={(status?.committedRows ?? 0).toLocaleString()} />
        <StatusMetric
          label={t('participants.latest_committed')}
          value={formatOptionalDateTime(status?.lastCommittedAt)}
        />
        <StatusMetric
          label={t('participants.latest_window_end')}
          value={formatOptionalDateTime(status?.lastObservationEndAt)}
        />
      </div>
    </div>
  );
}

function SensorBucket({
  sensors,
  title,
  variant,
}: {
  sensors: string[];
  title: string;
  variant: 'muted' | 'success' | 'warning';
}) {
  const { t } = useTranslator();
  if (sensors.length === 0) return null;
  return (
    <div className="space-y-1">
      <p className="text-xs font-medium text-muted-foreground">
        {title} ({sensors.length})
      </p>
      <div className="flex flex-wrap gap-1">
        {sensors.map((sensor) => (
          <Badge casing="natural" key={sensor} variant={variant}>
            {translateCatalog(t, 'android_sensor', sensor, formatSensorLabel(sensor))}
          </Badge>
        ))}
      </div>
    </div>
  );
}

function ParticipantExpandedDetails({
  hardwareSensorsEnabled,
  participant,
  studyId,
  participantAcknowledgments,
  participantDevices,
  participantSensors,
  iosUploadStatus,
  selectedAndroidSensors,
}: {
  hardwareSensorsEnabled: boolean;
  participant: Participant;
  studyId: string;
  participantAcknowledgments: CollectionAcknowledgmentEntry[];
  participantDevices: StudyDeviceInstance[];
  participantSensors: StudySensorAvailability[];
  iosUploadStatus?: IosUploadStatus | undefined;
  selectedAndroidSensors: string[];
}) {
  const { t } = useTranslator();
  const deviceInstances = summarizeDeviceInstances(participantDevices, (deviceType) => {
    if (deviceType === 'Ios') return platformName(t, 'ios');
    if (deviceType === 'Android') return platformName(t, 'android');
    return t('participants.unknown_device_type');
  });
  const sensorProfiles = dedupeSensorProfiles(participantSensors);
  const sensorReports = dedupeSensorReports(participantSensors);

  return (
    <div className="space-y-3">
      <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        {t('participants.device_instances', { count: String(deviceInstances.totalInstances) })}
      </div>
      {deviceInstances.totalInstances === 0 ? (
        <p className="text-sm text-muted-foreground">{t('participants.no_device_instances')}</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {deviceInstances.byType.map(({ instanceCount, label }) => (
            <Badge casing="natural" key={label} variant="muted">
              {t('participants.instance_badge', { label })}
              {instanceCount > 1 && <span className="ml-1 opacity-70">×{instanceCount}</span>}
            </Badge>
          ))}
        </div>
      )}

      <AcknowledgmentsCard entries={participantAcknowledgments} />
      <IosUploadStatusPanel participantDevices={participantDevices} status={iosUploadStatus} />
      <AndroidDiagnosticsPanel participantId={participant.participantId} studyId={studyId} />

      {sensorProfiles.length > 0 && (
        <>
          <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {t('participants.sensor_matrix')}
          </div>
          <p className="text-xs text-muted-foreground">{t('participants.sensor_matrix_note')}</p>
          {sensorProfiles.some((profile) => profile.count > 1) && (
            <p className="text-xs text-muted-foreground">{t('participants.sensor_matrix_dupes')}</p>
          )}
          <div className="grid gap-3 md:grid-cols-2">
            {sensorReports.map((report) => {
              const acknowledgments = participant.withdrawnAt
                ? EMPTY_ARRAY
                : participantAcknowledgments.filter(
                    (entry) => entry.sourceRandomDeviceId === report.sourceRandomDeviceId,
                  );
              const buckets = sensorBucketsForReport({
                acknowledgments,
                hardwareSensorsEnabled,
                report,
                selectedAndroidSensors,
              });
              const acknowledged = buckets.consented.length > 0;
              return (
                <div
                  className="space-y-3 rounded-lg border border-border bg-card/70 p-3"
                  key={report.sourceRandomDeviceId}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        {t('participants.app_instance')}
                      </p>
                      <p className="font-mono text-xs">{shortRandomDeviceId(report.sourceRandomDeviceId)}</p>
                    </div>
                    <Badge variant={acknowledged ? 'success' : hardwareSensorsEnabled ? 'warning' : 'muted'}>
                      {acknowledged
                        ? t('participants.hw_consented')
                        : hardwareSensorsEnabled
                          ? t('participants.hw_not_consented')
                          : t('participants.hw_not_enabled')}
                    </Badge>
                  </div>
                  <SensorBucket
                    sensors={buckets.consented}
                    title={t('participants.consented_on_device')}
                    variant="success"
                  />
                  <SensorBucket
                    sensors={buckets.notConsented}
                    title={t('participants.not_consented_on_device')}
                    variant="warning"
                  />
                  <SensorBucket
                    sensors={buckets.available}
                    title={t('participants.available_on_device')}
                    variant="muted"
                  />
                  <SensorBucket
                    sensors={buckets.unavailable}
                    title={t('participants.not_available_on_device')}
                    variant="muted"
                  />
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

function ParticipantTagBadges({ tags }: { tags: string[] }) {
  if (tags.length === 0) return null;

  return (
    <div className="flex gap-1">
      {tags.map((tag) => (
        <Badge key={tag} variant="muted">
          {tag}
        </Badge>
      ))}
    </div>
  );
}

/** An enrolled participant is collecting unless the server's reading of their decisions says otherwise. */
function EnrolledCollectionState({ consentState }: { consentState?: ParticipantConsentState | null | undefined }) {
  const { t } = useTranslator();
  const declined = consentState?.declinedRequiredSources ?? [];
  const awaiting = consentState?.sourcesAwaitingDecision ?? [];
  if (declined.length > 0)
    return (
      <div className="space-y-1">
        <Badge variant="warning">{t('participants.collection_stopped')}</Badge>
        <p className="text-xs text-muted-foreground">
          {t('participants.declined_required', { sources: sourceNames(t, declined) })}
        </p>
      </div>
    );
  return (
    <div className="space-y-1">
      <span className="text-xs text-muted-foreground">{t('participants.enrolled')}</span>
      {awaiting.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {t('participants.awaiting_review', { sources: sourceNames(t, awaiting) })}
        </p>
      )}
    </div>
  );
}

/** Marks a row whose device's uploads this server refused, linking to Compliance where each refusal is listed. */
function RefusalMarks({
  needsServerUpdate,
  studyId,
  uploadsRefused,
}: {
  needsServerUpdate: boolean | undefined;
  studyId: string;
  uploadsRefused: boolean | undefined;
}) {
  const { t } = useTranslator();
  if (!needsServerUpdate && !uploadsRefused) return null;
  return (
    <Link className="mt-1 flex flex-wrap gap-1" to={`/studies/${encodeURIComponent(studyId)}/compliance`}>
      {needsServerUpdate && (
        <Badge casing="natural" variant="warning">
          {t('participants.server_update_mark')}
        </Badge>
      )}
      {uploadsRefused && (
        <Badge casing="natural" variant="warning">
          {t('participants.upload_refused_mark')}
        </Badge>
      )}
    </Link>
  );
}

/** Delete, shown only to an owner of the study. */
function DeleteParticipantItem({ canDelete, onDelete }: { canDelete: boolean; onDelete: () => void }) {
  const { t } = useTranslator();
  if (!canDelete) return null;
  return (
    <DropdownMenuItem variant="destructive" onClick={onDelete}>
      <Trash2 className="mr-2 h-4 w-4" />
      {t('common.delete')}
    </DropdownMenuItem>
  );
}

function ParticipantRowBody({
  pendingEnrollment,
  canDelete,
  clockOriginMs,
  colCount,
  handleSingleDelete,
  hardwareSensorsEnabled,
  hasTud,
  isExpanded,
  isSelected,
  needsServerUpdate,
  uploadsRefused,
  participant,
  studyId,
  participantAcknowledgments,
  participantDevices,
  participantSensors,
  iosUploadStatus,
  ps,
  selectedAndroidSensors,
  setModal,
  toggleExpanded,
  toggleSelected,
}: ParticipantRowProps) {
  const { t } = useTranslator();
  return (
    <Fragment>
      <TableRow variant="lazy" data-state={isSelected ? 'selected' : undefined} role="row">
        <TableCell role="cell">
          {/* The label gives the 16px box a 44px hit area (WCAG 2.5.5). */}
          <label className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center">
            <input
              aria-label={t('participants.select_participant', { id: participant.participantId })}
              checked={isSelected}
              className="h-4 w-4 rounded border-border text-primary"
              onChange={() => toggleSelected(participant.participantId)}
              type="checkbox"
            />
          </label>
        </TableCell>
        <TableCell padding="selection" role="cell">
          <button
            aria-expanded={isExpanded}
            aria-label={t(isExpanded ? 'participants.collapse_row' : 'participants.expand_row', {
              id: participant.participantId,
            })}
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={() => toggleExpanded(participant.participantId)}
            type="button"
          >
            {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
        </TableCell>
        <TableCell role="cell" weight="medium">
          <div className="flex flex-wrap items-center gap-2">
            <span className="wrap-anywhere" translate="no">
              {participant.participantId}
            </span>
            <ParticipantTagBadges tags={participant.participantTags} />
          </div>
          {pendingEnrollment && (
            <CancelPendingEnrollmentButton studyId={studyId} participantId={participant.participantId} />
          )}
        </TableCell>
        <TableCell role="cell">
          {/* Nearly every participant is ENROLLED, so badging all of them carries no
              information. Render the expected state quietly and let the exceptions
              (withdrawn, paused, …) keep the badge treatment. */}
          {participant.withdrawnAt ? (
            <div className="space-y-1">
              <Badge variant="muted">{t('participants.withdrawn')}</Badge>
              <div className="text-xs text-muted-foreground">{formatDisplayDateTime(participant.withdrawnAt)}</div>
            </div>
          ) : participant.processingBlockedAt && canChangeProcessing(participant) ? (
            <div className="space-y-1">
              <Badge variant="muted">{t('participants.processing_blocked')}</Badge>
              <p className="text-xs text-muted-foreground">
                {statusLabel(t, 'participation', participant.participationStatus)}
              </p>
            </div>
          ) : participant.participationStatus === PARTICIPATION_STATUS.ENROLLED ? (
            <EnrolledCollectionState consentState={participant.consentState} />
          ) : (
            <Badge variant={getStatusVariant(participant.participationStatus)}>
              {statusLabel(t, 'participation', participant.participationStatus)}
            </Badge>
          )}
        </TableCell>
        <TableCell role="cell">
          <ParticipantActivityCell clockOriginMs={clockOriginMs} hasTud={hasTud} ps={ps} />
          <RefusalMarks needsServerUpdate={needsServerUpdate} studyId={studyId} uploadsRefused={uploadsRefused} />
        </TableCell>
        <TableCell className="text-right" role="cell">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button aria-label={t('participants.more_actions')} size="icon" variant="ghost">
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => setModal({ type: 'info', participant })}>
                <Info className="mr-2 h-4 w-4" />
                {t('participants.info')}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setModal({ type: 'team_notes', participant })}>
                <NotebookPen className="mr-2 h-4 w-4" />
                {t('participants.team_notes')}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setModal({ type: 'tags', participant })}>
                <Edit3 className="mr-2 h-4 w-4" />
                {t('participants.edit_tags')}
              </DropdownMenuItem>
              {isStatusRevision(participant.statusRevision) && canChangeEnrollment(participant) && (
                <DropdownMenuItem onClick={() => setModal({ type: 'enrollment', participant })}>
                  <RefreshCw className="mr-2 h-4 w-4" />
                  {t('participants.change_enrollment')}
                </DropdownMenuItem>
              )}
              {isStatusRevision(participant.statusRevision) && canChangeProcessing(participant) && (
                <DropdownMenuItem onClick={() => setModal({ type: 'processing', participant })}>
                  {t(
                    participant.processingBlockedAt
                      ? 'participants.unblock_processing'
                      : 'participants.block_processing',
                  )}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                onClick={() => setModal({ type: 'download', participantIds: [participant.participantId] })}
              >
                <Download className="mr-2 h-4 w-4" />
                {t('participants.download_data')}
              </DropdownMenuItem>
              <DeleteParticipantItem
                canDelete={canDelete}
                onDelete={() => handleSingleDelete(participant.participantId)}
              />
            </DropdownMenuContent>
          </DropdownMenu>
        </TableCell>
      </TableRow>

      {/* Expanded device row */}
      {isExpanded && (
        <TableRow role="row">
          <TableCell tone="expanded" colSpan={colCount} role="cell">
            <ParticipantExpandedDetails
              hardwareSensorsEnabled={hardwareSensorsEnabled}
              participant={participant}
              studyId={studyId}
              participantAcknowledgments={participantAcknowledgments}
              participantDevices={participantDevices}
              participantSensors={participantSensors}
              iosUploadStatus={iosUploadStatus}
              selectedAndroidSensors={selectedAndroidSensors}
            />
          </TableCell>
        </TableRow>
      )}
    </Fragment>
  );
}

export const ParticipantRow = memo(ParticipantRowBody);
ParticipantRow.displayName = 'ParticipantRow';

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: This route coordinates participant queries, selection, and modal state; row rendering is delegated.
export function StudyParticipantsPage() {
  const { studyId = '' } = useParams<{ studyId: string }>();
  const { t } = useTranslator();
  const { data: study, refetch: refetchStudy } = useGetStudySummaryQuery(studyId, { skip: !studyId });
  const {
    data: participants = [],
    error: participantsError,
    isError: isParticipantsError,
    isFetching: isParticipantsFetching,
    isLoading: isParticipantsLoading,
    refetch: refetchParticipants,
  } = useGetStudyParticipantsQuery(studyId, { skip: !studyId });
  const pendingQuery = useGetPendingEnrollmentsQuery(studyId, {
    skip: !studyId,
    pollingInterval: 30_000,
    skipPollingIfUnfocused: true,
    // RTK arms each poll with the focus state of that moment, so focus alone would wait up to two intervals.
    refetchOnFocus: true,
  });
  const { data: pendingEnrollments = EMPTY_ARRAY } = pendingQuery;

  const statsQuery = useGetParticipantStatsQuery(studyId, { skip: !studyId });
  const { data: uploadRefusals } = useGetUploadRefusalsQuery(studyId, { skip: !studyId });
  const refusalMarks = useMemo(() => {
    const marks = { refused: new Set<string>(), update: new Set<string>() };
    for (const entry of uploadRefusals?.entries ?? []) {
      (entry.kind === 'SERVER_UPDATE_REQUIRED' ? marks.update : marks.refused).add(entry.participantId);
    }
    return marks;
  }, [uploadRefusals]);
  const { data: stats = EMPTY_PARTICIPANT_MAP, isLoading: isStatsLoading } = statsQuery;

  const enrolledCount = participants.filter((p) => p.participationStatus === PARTICIPATION_STATUS.ENROLLED).length;
  // OWNER on the study ACL is what the ADMIN key scope requires; a researcher without it never sees Delete.
  const { currentData: scopes } = useGetStudyApiKeyScopesQuery(studyId, { skip: !studyId });
  const isOwner = scopes?.includes('ADMIN') === true;
  const { currentData: limits } = useGetStudyLimitsQuery(studyId, { skip: !studyId });
  const participantLimit = limits?.participantLimit ?? null;

  const [registerParticipant, { isLoading: isRegistering }] = useRegisterParticipantMutation();
  const [deleteParticipants, { isLoading: isDeletingBatch }] = useDeleteStudyParticipantsMutation();

  const [newParticipantId, setNewParticipantId] = useState('');
  const [registrationAttempted, setRegistrationAttempted] = useState(false);
  const participantIdInput = useRef<HTMLInputElement>(null);
  const { searchQuery, setSearchQuery, sort, handleSort, page, showMore } = useListSearchParams(
    ['activity', 'id', 'status'],
    'id',
  );
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [actionError, setActionError] = useState<string | null>(null);
  const deletionsQuery = useGetStudyDeletionsQuery(studyId, { skip: !studyId, refetchOnMountOrArgChange: true });
  const [queuedByStudy, setQueuedByStudy] = useState<Map<string, readonly string[]>>(() => new Map());
  const queuedOperationIds = queuedByStudy.get(studyId) ?? EMPTY_ARRAY;
  const persistedOperations = deletionsQuery.currentData ?? [];
  const persistedIds = new Set(persistedOperations.map(({ operationId }) => operationId));
  const deletionOperations: (Partial<DataDeletionOperation> & { operationId: string })[] = [
    ...persistedOperations,
    ...queuedOperationIds.filter((id) => !persistedIds.has(id)).map((operationId) => ({ operationId })),
  ];
  const deletionStatusError = deletionsQuery.isError
    ? getErrorMessage(deletionsQuery.error, t('participants.refresh_deletion_failed'))
    : null;
  const [params, updateParams] = useSearchParamsUpdate();
  const expanded = params.get('expanded') ?? '';
  const expandedRows = useMemo(() => new Set(expanded.split(',').filter(Boolean)), [expanded]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [modal, setModal] = useState<ModalState>({ type: 'none' });
  const visibleCount = page * PARTICIPANT_PAGE_SIZE;

  const hasExpandedRows = expandedRows.size > 0;
  const needsDevices = hasExpandedRows || participantLimit !== null;
  const devicesQuery = useGetStudyDevicesQuery(studyId, { skip: !studyId || !needsDevices });
  const { data: devices = EMPTY_PARTICIPANT_MAP } = devicesQuery;
  const iosUploadQuery = useGetIosUploadStatusQuery(studyId, { skip: !studyId || !hasExpandedRows });
  const { data: iosUploadStatus = EMPTY_PARTICIPANT_MAP } = iosUploadQuery;
  const collectionQuery = useGetStudyDataCollectionSettingQuery(studyId, { skip: !studyId });
  const { data: dataCollectionSetting } = collectionQuery;
  const sensorsQuery = useGetStudySensorAvailabilityQuery(studyId, {
    skip: !studyId || !hasExpandedRows,
  });
  const { data: sensorAvailability = [] } = sensorsQuery;
  const acknowledgmentsQuery = useGetStudyCollectionAcknowledgmentsQuery(
    { studyId },
    { skip: !studyId || !hasExpandedRows },
  );
  const { data: acknowledgments = [] } = acknowledgmentsQuery;
  const secondaryQueries = [
    pendingQuery,
    statsQuery,
    collectionQuery,
    ...(needsDevices ? [devicesQuery] : []),
    ...(hasExpandedRows ? [iosUploadQuery, sensorsQuery, acknowledgmentsQuery] : []),
  ];
  const secondaryFailure = secondaryQueries.find((query) => query.isError);

  const modules = useMemo(() => (study?.modules ? Object.keys(study.modules) : []), [study?.modules]);
  const hasTud = modules.includes('TIME_USE_DIARY');
  const pendingEnrollmentIds = useMemo(() => new Set(pendingEnrollments), [pendingEnrollments]);
  const registeredParticipantIds = useMemo(() => new Set(participants.map((p) => p.participantId)), [participants]);
  const selectedAndroidSensors = useMemo(
    () =>
      dataCollectionSetting
        ? OFFERED_ANDROID_SOURCES.flatMap((source) =>
            source.sensorType && collectionSourceEnabled(source, dataCollectionSetting.android?.sources?.[source.value])
              ? [source.sensorType]
              : [],
          )
        : [],
    [dataCollectionSetting],
  );
  const hardwareSensorsEnabled = selectedAndroidSensors.length > 0;

  // Filter participants by search query (deferred to avoid jank on large lists)
  const searchedParticipants = useMemo(() => {
    if (!deferredSearchQuery.trim()) return participants;
    const q = deferredSearchQuery.toLowerCase();
    return participants.filter((p) => {
      if (p.participantId.toLowerCase().includes(q)) return true;
      if (p.participationStatus.toLowerCase().includes(q)) return true;
      if (p.participantTags.some((t) => t.toLowerCase().includes(q))) return true;
      return false;
    });
  }, [participants, deferredSearchQuery]);

  // Sort by latest participant activity. Per-device upload gaps are shown in Compliance.
  const filteredParticipants = useMemo(() => {
    const direction = sort.dir === 'asc' ? 1 : -1;
    const lastActivity = (participantId: string): number | null => {
      const ps = stats[participantId];
      const times = [ps?.androidLastPing, ps?.iosLastPing, ps?.tudLastDate]
        .map((value) => (value ? parseDisplayDate(value).getTime() : Number.NaN))
        .filter((value) => !Number.isNaN(value));
      return times.length > 0 ? Math.max(...times) : null;
    };
    return [...searchedParticipants].sort((a, b) => {
      if (sort.key === 'status') {
        return direction * a.participationStatus.localeCompare(b.participationStatus);
      }
      if (sort.key === 'activity') {
        return compareActivity(lastActivity(a.participantId), lastActivity(b.participantId), direction);
      }
      return direction * a.participantId.localeCompare(b.participantId);
    });
  }, [searchedParticipants, sort, stats]);
  // Limit: client-side paging only; the full list is still fetched. Server paging if studies reach thousands.
  const visibleParticipants = filteredParticipants.slice(0, visibleCount);
  const hiddenCount = filteredParticipants.length - visibleParticipants.length;

  // Stable reference for setModal — useCallback prevents React.memo invalidation on ParticipantRow
  const stableSetModal = useCallback((state: ModalState) => setModal(state), []);

  const handleSingleDelete = useCallback(
    (participantId: string) => {
      stableSetModal({ type: 'delete-confirm', participantIds: [participantId] });
    },
    [stableSetModal],
  );

  const toggleExpanded = useCallback(
    (id: string) => {
      const next = new Set(expandedRows);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      updateParams({ expanded: [...next].join(',') });
    },
    [expandedRows, updateParams],
  );

  const toggleSelected = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const sensorAvailabilityMap = useMemo(() => {
    const map = Object.create(null) as Record<string, (typeof sensorAvailability)[number][]>;
    for (const entry of sensorAvailability) {
      const list = map[entry.participantId] ?? [];
      list.push(entry);
      map[entry.participantId] = list;
    }
    return map;
  }, [sensorAvailability]);

  const acknowledgmentsMap = useMemo(() => {
    const map = Object.create(null) as Record<string, CollectionAcknowledgmentEntry[]>;
    for (const entry of acknowledgments) {
      const list = map[entry.participantId] ?? [];
      list.push(entry);
      map[entry.participantId] = list;
    }
    return map;
  }, [acknowledgments]);

  if (!studyId) {
    return <MissingStudyIdPanel section={t('participants.section')} />;
  }

  const newIdInvalid =
    (registrationAttempted || newParticipantId.trim() !== '') && !PARTICIPANT_ID_RULE.test(newParticipantId.trim());

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!PARTICIPANT_ID_RULE.test(newParticipantId.trim())) {
      setRegistrationAttempted(true);
      participantIdInput.current?.focus();
      return;
    }
    setActionError(null);
    try {
      const registered = newParticipantId.trim();
      await registerParticipant({ participantId: registered, studyId }).unwrap();
      setNewParticipantId('');
      setRegistrationAttempted(false);
      // Registering is only half of enrollment — the device still has to scan a code.
      // Hand the researcher that code for the ID they just typed instead of making them
      // reopen the QR dialog and type it a second time.
      setModal({ type: 'qr', participantId: registered });
    } catch (err: unknown) {
      setActionError(
        isAlreadyRegisteredError(err)
          ? t('participants.already_registered')
          : getErrorMessage(err, t('participants.register_failed')),
      );
    }
  };

  const handleBulkDelete = async () => {
    if (modal.type !== 'delete-confirm') return;
    const requested = modal.participantIds;
    setActionError(null);
    try {
      const operationIds = await deleteParticipants({ participantIds: requested, studyId }).unwrap();
      setQueuedByStudy((current) =>
        new Map(current).set(studyId, [...new Set([...(current.get(studyId) ?? []), ...operationIds])]),
      );
      setSelectedIds(new Set());
      setModal({ type: 'none' });
      void deletionsQuery.refetch();
      if (operationIds.length < requested.length) {
        setActionError(
          t('participants.queued_partial', {
            queued: String(operationIds.length),
            requested: String(requested.length),
          }),
        );
      }
    } catch (err: unknown) {
      setActionError(getErrorMessage(err, t('participants.delete_failed')));
    }
  };

  // Select all acts on the rows on screen, so a bulk action never reaches rows nobody saw.
  const allVisibleSelected =
    visibleParticipants.length > 0 && visibleParticipants.every((p) => selectedIds.has(p.participantId));
  const toggleSelectAll = () => {
    setSelectedIds(allVisibleSelected ? new Set() : new Set(visibleParticipants.map((p) => p.participantId)));
  };

  const isLoading = isParticipantsLoading || isStatsLoading;

  // select · expand · id · status · activity · actions; per-platform dates share the activity cell.
  const colCount = 6;

  return (
    <div className="space-y-6">
      {/* No "Open bulk downloads" action here — the Bulk Downloads tab directly above
          navigates to the same route. */}
      <SectionHeader
        size="compact"
        // The enrolled count against the limit is on the study header above every tab; it is not repeated here.
        description={t('participants.header_description', {
          enrolled: String(enrolledCount),
          registered: String(participants.length),
        })}
        eyebrow={t('participants.section')}
        icon={<Users className="h-3.5 w-3.5" />}
        actions={
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              void refetchParticipants();
              for (const query of secondaryQueries) void query.refetch();
            }}
          >
            <RefreshCw className="mr-2 h-4 w-4" />
            {t('participants.refresh')}
          </Button>
        }
        title={t('participants.section')}
      />

      {actionError && (
        <StatePanel
          className="max-w-none"
          description={actionError}
          eyebrow={t('common.error')}
          icon={<CircleAlert className="h-5 w-5" />}
          title={t('common.operation_failed')}
          tone="destructive"
        />
      )}

      <DeletionStatusCard
        studyId={studyId}
        operations={deletionOperations}
        error={deletionStatusError}
        isFetching={deletionsQuery.isFetching}
        onRefresh={() => void deletionsQuery.refetch()}
      />

      {/* One toolbar: filter the list on the left, add to it on the right. */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label={t('participants.search_aria')}
            name="participant-search"
            type="search"
            variant="search"
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('participants.search_aria')}
            value={searchQuery}
          />
        </div>
        <div className="flex flex-col gap-3 sm:flex-row">
          <form
            className="flex flex-col gap-3 sm:flex-row"
            onSubmit={(event) => {
              void handleRegister(event);
            }}
          >
            <div className="flex flex-col gap-1">
              <Input
                ref={participantIdInput}
                aria-describedby={newIdInvalid ? 'new-participant-id-error' : undefined}
                aria-invalid={newIdInvalid}
                aria-label={t('participants.new_id_aria')}
                name="participant-id"
                autoComplete="off"
                spellCheck={false}
                className="sm:w-56"
                onChange={(e) => setNewParticipantId(e.target.value)}
                placeholder={t('participants.new_id_placeholder')}
                value={newParticipantId}
              />
              {newIdInvalid && (
                <p className="text-xs text-destructive sm:w-56" id="new-participant-id-error" role="alert">
                  {t('participants.new_id_invalid')}
                </p>
              )}
            </div>
            <Button disabled={isRegistering} type="submit">
              {isRegistering ? (
                <LoaderCircle className="mr-1.5 h-4 w-4 animate-spin" />
              ) : (
                <UserPlus className="mr-1.5 h-4 w-4" />
              )}
              {t('participants.register')}
            </Button>
          </form>
          <Button onClick={() => setModal({ type: 'qr' })} type="button" variant="outline">
            <QrCode className="mr-1.5 h-4 w-4" />
            {t('participants.qr_enrollment')}
          </Button>
        </div>
      </div>

      {/* Bulk action bar */}
      {selectedIds.size > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-primary/30 bg-primary/5 px-4 py-3">
          <span className="text-sm font-medium">
            {t('participants.selected_count', { count: String(selectedIds.size) })}
          </span>
          <div className="flex-1" />
          <Button
            onClick={() => setModal({ type: 'download', participantIds: [...selectedIds] })}
            size="sm"
            variant="outline"
          >
            <Download className="mr-1.5 h-4 w-4" />
            {t('participants.download_data_count', { count: String(selectedIds.size) })}
          </Button>
          {isOwner && (
            <Button
              onClick={() => setModal({ type: 'delete-confirm', participantIds: [...selectedIds] })}
              size="sm"
              variant="destructive"
            >
              <Trash2 className="mr-1.5 h-4 w-4" />
              {t('participants.delete_selected_count', { count: String(selectedIds.size) })}
            </Button>
          )}
        </div>
      )}

      {isLoading ? (
        <TableSkeleton label={t('participants.loading_title')} />
      ) : secondaryFailure ? (
        <StatePanel
          description={getErrorMessage(secondaryFailure.error, t('participants.details_failed'))}
          title={t('common.request_failed')}
          icon={<CircleAlert className="h-5 w-5" />}
          onRetry={() => void secondaryFailure.refetch()}
          tone="destructive"
        />
      ) : secondaryQueries.some((query) => query.isLoading) ? (
        <TableSkeleton label={t('common.loading')} />
      ) : isParticipantsError ? (
        <StatePanel
          className="max-w-none"
          description={getErrorMessage(participantsError, t('participants.load_error_fallback'))}
          eyebrow={t('common.error')}
          icon={<CircleAlert className="h-5 w-5" />}
          isRetrying={isParticipantsFetching}
          onRetry={() =>
            refetchParticipants()
              .unwrap()
              .catch(() => undefined)
          }
          title={t('participants.load_error_title')}
          tone="destructive"
        />
      ) : (
        <Card variant="table">
          <Table mobileLayout="participants" role="table">
            <TableHeader role="rowgroup">
              <TableRow role="row">
                <TableHead className="w-12 max-lg:w-auto" role="columnheader">
                  <label className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center">
                    <input
                      aria-label={t('participants.select_all')}
                      checked={allVisibleSelected}
                      className="h-4 w-4 rounded border-border text-primary"
                      onChange={toggleSelectAll}
                      type="checkbox"
                    />
                  </label>
                </TableHead>
                <TableHead className="w-12 max-lg:sr-only" role="columnheader">
                  <span className="sr-only">{t('participants.expand_row_header')}</span>
                </TableHead>
                <SortableTableHead onSort={handleSort} sort={sort} sortKey="id">
                  {t('common.participant_id')}
                </SortableTableHead>
                <SortableTableHead onSort={handleSort} sort={sort} sortKey="status">
                  {t('participants.col_status')}
                </SortableTableHead>
                <SortableTableHead onSort={handleSort} sort={sort} sortKey="activity">
                  {t('participants.col_activity')}
                </SortableTableHead>
                <TableHead className="text-right max-lg:sr-only" role="columnheader">
                  {t('participants.col_actions')}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody role="rowgroup">
              {filteredParticipants.length === 0 ? (
                <TableRow role="row">
                  <TableCell className="h-24 text-center" colSpan={colCount} role="cell">
                    {searchQuery ? t('participants.no_match') : t('participants.none_found')}
                  </TableCell>
                </TableRow>
              ) : (
                visibleParticipants.map((participant) => (
                  <ParticipantRow
                    pendingEnrollment={pendingEnrollmentIds.has(participant.participantId)}
                    canDelete={isOwner}
                    clockOriginMs={study?.clockOriginMs}
                    colCount={colCount}
                    handleSingleDelete={handleSingleDelete}
                    hardwareSensorsEnabled={hardwareSensorsEnabled}
                    hasTud={hasTud}
                    isExpanded={expandedRows.has(participant.participantId)}
                    isSelected={selectedIds.has(participant.participantId)}
                    key={participant.participantId}
                    participant={participant}
                    studyId={studyId}
                    participantAcknowledgments={acknowledgmentsMap[participant.participantId] ?? EMPTY_ARRAY}
                    participantDevices={devices[participant.participantId] ?? EMPTY_ARRAY}
                    participantSensors={sensorAvailabilityMap[participant.participantId] ?? EMPTY_ARRAY}
                    iosUploadStatus={iosUploadStatus[participant.participantId]}
                    ps={stats[participant.participantId]}
                    needsServerUpdate={refusalMarks.update.has(participant.participantId)}
                    uploadsRefused={refusalMarks.refused.has(participant.participantId)}
                    selectedAndroidSensors={selectedAndroidSensors}
                    setModal={stableSetModal}
                    toggleExpanded={toggleExpanded}
                    toggleSelected={toggleSelected}
                  />
                ))
              )}
            </TableBody>
          </Table>
          {hiddenCount > 0 && (
            <div className="flex justify-center border-t border-border p-3">
              <Button onClick={showMore} variant="outline">
                {t('participants.show_more', { count: hiddenCount, hidden: hiddenCount, step: PARTICIPANT_PAGE_SIZE })}
              </Button>
            </div>
          )}
        </Card>
      )}

      {/* Modals */}
      {modal.type === 'qr' && (
        <QrEnrollmentModal
          onClose={() => setModal({ type: 'none' })}
          participantId={modal.participantId}
          registeredParticipantIds={registeredParticipantIds}
          studyId={studyId}
        />
      )}

      {modal.type === 'info' && study && (
        <ParticipantInfoModal
          refreshStudy={() => refetchStudy().unwrap()}
          modules={modules}
          onClose={() => setModal({ type: 'none' })}
          participant={modal.participant}
          studyId={studyId}
        />
      )}

      {modal.type === 'enrollment' && (
        <ChangeEnrollmentModal
          onClose={() => setModal({ type: 'none' })}
          participant={modal.participant}
          studyId={studyId}
        />
      )}

      {modal.type === 'tags' && (
        <ParticipantTagsEditor
          onClose={() => setModal({ type: 'none' })}
          participant={modal.participant}
          studyId={studyId}
        />
      )}

      {modal.type === 'team_notes' && (
        <StudyTeamNotesDialog
          onClose={() => setModal({ type: 'none' })}
          participantId={modal.participant.participantId}
          studyId={studyId}
        />
      )}

      {modal.type === 'processing' && (
        <ParticipantProcessingDialog
          participant={modal.participant}
          studyId={studyId}
          onClose={() => setModal({ type: 'none' })}
        />
      )}
      {modal.type === 'download' && (
        <DownloadParticipantDataModal
          onClose={() => setModal({ type: 'none' })}
          participantIds={modal.participantIds}
          studyId={studyId}
        />
      )}

      {/* Delete confirmation dialog */}
      <Dialog
        onOpenChange={(open) => {
          if (!open) setModal({ type: 'none' });
        }}
        open={modal.type === 'delete-confirm'}
      >
        <DialogContent className="w-11/12 max-w-md">
          <DialogTitle tone="destructive">
            {modal.type === 'delete-confirm' && modal.participantIds.length > 1
              ? t('participants.delete_title_many')
              : t('participants.delete_title_one')}
          </DialogTitle>
          <DialogDescription>
            {modal.type === 'delete-confirm' && modal.participantIds.length === 1
              ? t('participants.remove_one_description', { id: modal.participantIds[0] ?? '' })
              : modal.type === 'delete-confirm'
                ? t('participants.remove_many_description', { count: String(modal.participantIds.length) })
                : ''}
          </DialogDescription>
          {modal.type === 'delete-confirm' && modal.participantIds.length > 1 && (
            <ul className="break-all rounded border border-border p-3 text-sm" translate="no">
              {modal.participantIds.map((id) => (
                <li key={id}>{id}</li>
              ))}
            </ul>
          )}
          {actionError && (
            <p className="text-sm font-medium text-destructive" role="alert">
              {actionError}
            </p>
          )}
          <div className="flex justify-end gap-3 pt-4">
            <Button onClick={() => setModal({ type: 'none' })} variant="ghost">
              {t('common.cancel')}
            </Button>
            <Button
              disabled={isDeletingBatch}
              onClick={() => {
                void handleBulkDelete();
              }}
              variant="destructive"
            >
              {isDeletingBatch ? t('common.deleting') : t('common.delete')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
