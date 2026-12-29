import { Download, LoaderCircle } from 'lucide-react';
import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { type ParticipantDataType, SYNC_EXPORT_MAX_FILENAME_CHARS } from '@/generated/chronicle-contracts';
import { platformName, type Translator, translateCatalog, useTranslator } from '@/i18n';
import { getErrorMessage } from '@/lib/errors';
import { isReversedDateRange } from '@/lib/format';
import { type ParticipantDataTypeOption, participantDataTypesForAvailability } from '@/lib/participant-data-types';
import { COLLECTION_PLATFORM_ORDER, type CollectionPlatform } from '@/lib/study-constants';
import { toSyncExportSelection } from '@/lib/sync-export-selection';
import {
  TIME_USE_DIARY_DATA_TYPE,
  TIME_USE_DIARY_DATA_TYPES,
  type TimeUseDiaryDataType,
  useDownloadParticipantDataMutation,
  useDownloadParticipantTudDataMutation,
  useGetStudyExportAvailabilityQuery,
} from '@/state/study-operations-api';
import { useStudyTimeZone } from '@/state/study-time-zone';

type DownloadParticipantDataModalProps = {
  onClose: () => void;
  participantIds: string[];
  studyId: string;
};
const TUD_TYPE = { value: 'TimeUseDiary', platform: null, source: null } as const;
export const TUD_SUB_TYPE_LABELS = {
  DayTime: 'tud_exports.daytime',
  NightTime: 'tud_exports.nighttime',
  Summarized: 'tud_exports.summarized',
} as const satisfies Record<TimeUseDiaryDataType, string>;
const TUD_SUB_TYPES = TIME_USE_DIARY_DATA_TYPES.map((value) => ({ value, labelKey: TUD_SUB_TYPE_LABELS[value] }));

type DownloadOption = Pick<ParticipantDataTypeOption, 'label' | 'platform' | 'source'> & { value: string };

/** What a download holds, for the files whose name alone does not say: the split usage files and the study records. */
export const DOWNLOAD_CONTENTS = {
  AndroidAppUsage: 'download_modal.contents.AndroidAppUsage',
  AndroidCombinedUsage: 'download_modal.contents.AndroidCombinedUsage',
  AndroidOriginalChronicleUsage: 'download_modal.contents.AndroidOriginalChronicleUsage',
  IosScreenTime: 'download_modal.contents.IosScreenTime',
  IosScreenTime15Min: 'download_modal.contents.IosScreenTime15Min',
  StudyDates: 'download_modal.contents.StudyDates',
  EnrolledDevices: 'download_modal.contents.EnrolledDevices',
  DeviceSharing: 'download_modal.contents.DeviceSharing',
  ParticipantHistory: 'download_modal.contents.ParticipantHistory',
  StudyTeamNotes: 'download_modal.contents.StudyTeamNotes',
  ServerAvailability: 'download_modal.contents.ServerAvailability',
} as const satisfies Partial<Record<ParticipantDataType, string>>;

type DownloadDraft = {
  selectedType: string;
  tudSubType: TimeUseDiaryDataType;
  startDate: string;
  endDate: string;
  filename: string;
};

function dateRangeError(start: string, end: string, t: Translator['t']) {
  if (!start || !end) return null;
  if (isReversedDateRange(start, end)) return t('download_modal.range_reversed');
  return null;
}

function useDownloadForm({ onClose, participantIds, studyId }: DownloadParticipantDataModalProps) {
  const [downloadData, dataRequest] = useDownloadParticipantDataMutation();
  const [downloadTud, tudRequest] = useDownloadParticipantTudDataMutation();
  const typesQuery = useGetStudyExportAvailabilityQuery(studyId, { skip: !studyId });
  const { query: studyQuery, timeZone } = useStudyTimeZone(studyId);
  const { t } = useTranslator();
  const dataTypeOptions = participantDataTypesForAvailability(typesQuery.currentData?.dataTypes ?? []);
  const options: DownloadOption[] = [
    ...dataTypeOptions,
    ...(typesQuery.currentData?.timeUseDiary ? [{ ...TUD_TYPE, label: t('download_modal.tud_label') }] : []),
  ];
  const [draft, setDraft] = useState<DownloadDraft>(() => ({
    selectedType: options.length === 1 ? (options[0]?.value ?? '') : '',
    tudSubType: TIME_USE_DIARY_DATA_TYPE.dayTime,
    startDate: '',
    endDate: '',
    filename: '',
  }));
  const update = <K extends keyof DownloadDraft>(field: K, value: DownloadDraft[K]) =>
    setDraft((current) => ({ ...current, [field]: value }));
  const [error, setError] = useState<string | null>(null);
  const rangeError = dateRangeError(draft.startDate, draft.endDate, t);
  const selection = toSyncExportSelection(participantIds);
  const optionsError = typesQuery.isError ? getErrorMessage(typesQuery.error, t('common.download_failed')) : null;
  const studyError = studyQuery.isError
    ? getErrorMessage(studyQuery.error, t('bulk_downloads.load_error_fallback'))
    : null;
  const busy = dataRequest.isLoading || tudRequest.isLoading;
  const hasType = options.some(({ value }) => value === draft.selectedType);
  const canDownload = Boolean(selection && hasType && timeZone && !rangeError && !optionsError && !busy);
  const submit = async () => {
    if (!selection || !timeZone || !canDownload) return;
    setError(null);
    const args = {
      participantIds: selection,
      studyId,
      startDate: draft.startDate,
      endDate: draft.endDate,
      timeZone,
      ...(draft.filename ? { filename: draft.filename } : {}),
    };
    try {
      const dataType = dataTypeOptions.find(({ value }) => value === draft.selectedType)?.value;
      if (draft.selectedType === TUD_TYPE.value) await downloadTud({ ...args, dataType: draft.tudSubType }).unwrap();
      else if (dataType) await downloadData({ ...args, dataType }).unwrap();
      onClose();
    } catch (failure) {
      setError(getErrorMessage(failure, t('common.download_failed')));
    }
  };
  return {
    timeZone,
    draft,
    update,
    options,
    rangeError,
    busy,
    loading: typesQuery.isFetching || (!timeZone && !studyError),
    retry: () => {
      if (optionsError) void typesQuery.refetch();
      if (studyError) void studyQuery.refetch();
    },
    canDownload,
    submit,
    errors: { options: optionsError, study: studyError, request: error },
  };
}
type DownloadForm = ReturnType<typeof useDownloadForm>;

/** Shared downloads and surveys use their own labels. */
function optionLabel(t: Translator['t'], option: DownloadOption): string {
  if (option.value === TUD_TYPE.value) return option.label;
  return option.source
    ? translateCatalog(t, 'source', option.source, option.label)
    : translateCatalog(t, 'data_type', option.value, option.label);
}

/** The options of one platform under its name, then the exports that belong to no platform. */
function optionGroups(
  options: readonly DownloadOption[],
): { platform: CollectionPlatform | null; items: DownloadOption[] }[] {
  return [...COLLECTION_PLATFORM_ORDER, null].flatMap((platform) => {
    const items = options.filter((option) => option.platform === platform);
    return items.length > 0 ? [{ platform, items }] : [];
  });
}

function DownloadTypeFields({ form }: { form: DownloadForm }) {
  const { t } = useTranslator();
  const groups = optionGroups(form.options);
  // A heading per group only when more than one group is listed: one heading over every option says nothing.
  const headed = groups.length > 1;
  return (
    <>
      <div className="space-y-2">
        <Label>{t('download_modal.data_type')}</Label>
        {groups.map(({ platform, items }) => (
          <div className="space-y-1.5" data-export-platform={platform ?? 'other'} key={platform ?? 'other'}>
            {headed && (
              // No CSS uppercase: it would print iOS as IOS.
              <p className="text-xs font-semibold text-muted-foreground">
                {platform ? platformName(t, platform) : t('download_modal.other_exports')}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {items.map((option) => (
                <Button
                  key={option.value}
                  aria-pressed={form.draft.selectedType === option.value}
                  onClick={() => form.update('selectedType', option.value)}
                  size="sm"
                  variant={form.draft.selectedType === option.value ? 'selected' : 'outline'}
                >
                  {optionLabel(t, option)}
                </Button>
              ))}
            </div>
          </div>
        ))}
        {form.options.length === 0 && <p className="text-sm text-muted-foreground">{t('download_modal.no_types')}</p>}
        {Object.hasOwn(DOWNLOAD_CONTENTS, form.draft.selectedType) && (
          <p className="text-sm text-muted-foreground" data-download-contents={form.draft.selectedType}>
            {t(DOWNLOAD_CONTENTS[form.draft.selectedType as keyof typeof DOWNLOAD_CONTENTS])}
          </p>
        )}
      </div>
      {form.draft.selectedType === TUD_TYPE.value && (
        <div className="space-y-2">
          <Label>{t('download_modal.tud_type')}</Label>
          <div className="flex gap-2">
            {TUD_SUB_TYPES.map((option) => (
              <Button
                key={option.value}
                aria-pressed={form.draft.tudSubType === option.value}
                onClick={() => form.update('tudSubType', option.value)}
                size="sm"
                variant={form.draft.tudSubType === option.value ? 'selected' : 'outline'}
              >
                {t(option.labelKey)}
              </Button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

function DownloadDateInput({ field, form }: { field: 'startDate' | 'endDate'; form: DownloadForm }) {
  const { t } = useTranslator();
  const id = useId();
  const start = field === 'startDate';
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{t(start ? 'common.start_date' : 'common.end_date')}</Label>
      <Input
        id={id}
        name={id}
        max={start ? form.draft.endDate || undefined : undefined}
        min={start ? undefined : form.draft.startDate || undefined}
        aria-invalid={Boolean(form.rangeError)}
        onChange={(event) => form.update(field, event.target.value)}
        type="date"
        value={form.draft[field]}
      />
    </div>
  );
}

function DownloadFileFields({ form }: { form: DownloadForm }) {
  const { t } = useTranslator();
  const id = useId();
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <DownloadDateInput field="startDate" form={form} />
        <DownloadDateInput field="endDate" form={form} />
        <p className="text-xs text-muted-foreground sm:col-span-2">
          {form.timeZone && t('download_modal.time_zone', { zone: form.timeZone })}{' '}
          {t('download_modal.date_range_hint')}
        </p>
        {form.rangeError && (
          <p className="text-sm text-destructive sm:col-span-2" role="alert">
            {form.rangeError}
          </p>
        )}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={id}>{t('download_modal.filename_optional')}</Label>
        <Input
          id={id}
          name={id}
          maxLength={SYNC_EXPORT_MAX_FILENAME_CHARS}
          onChange={(event) => form.update('filename', event.target.value)}
          value={form.draft.filename}
        />
      </div>
    </>
  );
}

export function DownloadParticipantDataModal(props: DownloadParticipantDataModalProps) {
  const { t } = useTranslator();
  const form = useDownloadForm(props);
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
      open
    >
      <DialogContent className="w-11/12 max-w-lg">
        <DialogTitle>
          <Download className="mr-2 inline h-5 w-5" />
          {t('download_modal.title')}
        </DialogTitle>
        <DialogDescription>
          {props.participantIds.length > 1
            ? t('download_modal.description_many', { count: String(props.participantIds.length) })
            : t('download_modal.description_one', { id: props.participantIds[0] ?? '' })}
        </DialogDescription>
        <div className="mt-4 space-y-4">
          {form.loading && (
            <p role="status" className="text-sm text-muted-foreground">
              {t('common.loading')}
            </p>
          )}
          {Object.entries(form.errors).map(
            ([kind, message]) =>
              message && (
                <p key={kind} className="text-sm text-destructive" role="alert">
                  {message}
                </p>
              ),
          )}
          {(form.errors.options || form.errors.study) && (
            <Button variant="outline" onClick={form.retry}>
              {t('common.try_again')}
            </Button>
          )}
          <DownloadTypeFields form={form} />
          <DownloadFileFields form={form} />
          <div className="flex justify-end gap-3 border-t border-border pt-4">
            <Button onClick={props.onClose} variant="ghost">
              {t('common.cancel')}
            </Button>
            <Button disabled={!form.canDownload} onClick={() => void form.submit()}>
              {form.busy && <LoaderCircle className="mr-1.5 h-4 w-4 animate-spin" />}
              {t('common.download')}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
