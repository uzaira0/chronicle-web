import { Calendar, CircleAlert, Download, Mail, Phone } from 'lucide-react';
import { useMemo } from 'react';
import { Link, useParams } from 'react-router';

import { CollectionSourcesPanel } from '@/components/collection-sources-panel';
import { StatCard } from '@/components/stat-card';
import { StatePanel } from '@/components/state-panel';
import { QuarantinedRowsNotice, UploadRefusalNotice } from '@/components/study-notices';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { CopyButton } from '@/components/ui/copy-button';
import { type Translator, translateCatalog, useTranslator } from '@/i18n';
import { getErrorMessage } from '@/lib/errors';
import { formatDisplayDate } from '@/lib/format';
import {
  COLLECTION_PLATFORM_ORDER,
  type CollectionPlatform,
  collectionSourceEnabled,
  OFFERED_SOURCES,
  STUDY_FEATURES,
} from '@/lib/study-constants';
import {
  type StudyLimits,
  useGetStudyDataCollectionSettingQuery,
  useGetStudyLimitsQuery,
  useGetStudyParticipantsQuery,
  useGetStudySummaryQuery,
} from '@/state/study-operations-api';

const SOURCES_ON_KEYS: Record<CollectionPlatform, string> = {
  android: 'study_details.android_sources_on',
  ios: 'study_details.ios_sources_on',
};

const CAPABILITY_COPY_KEYS: Record<string, string> = {
  ANDROID_SENSOR: 'study_details.capability_android_sensor',
  CHRONICLE_DATA_COLLECTION: 'study_details.capability_data_collection',
  CHRONICLE_SURVEYS: 'study_details.capability_surveys',
  TIME_USE_DIARY: 'study_details.capability_tud',
};

/**
 * A stat only states a number once the number is known: an in-flight or failed request
 * shown as 0 would read as a measurement.
 */
function statValue(isLoading: boolean, isError: boolean, value: number): string | number {
  if (isLoading) return '…';
  if (isError) return '—';
  return value;
}

function DetailField({ children, label }: { children: React.ReactNode; label: string }) {
  return (
    <div>
      <p className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">{label}</p>
      <div className="mt-1">{children}</div>
    </div>
  );
}

function TimelineRow({ label, value, withBorder }: { label: string; value: string; withBorder?: boolean }) {
  return (
    <div className={`flex justify-between ${withBorder ? 'border-t border-border pt-3' : ''}`}>
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium">{value}</span>
    </div>
  );
}

/** The end the server enforces. Only a researcher sets one; without it the study runs until someone stops it. */
function studyEndLabel(limits: StudyLimits | undefined, t: Translator['t']): string {
  if (!limits) return t('common.na');
  return limits.studyEnds ? formatDisplayDate(limits.studyEnds) : t('study_details.open_ended');
}

export function StudyDetailsPage() {
  const { studyId = '' } = useParams<{ studyId: string }>();
  const { t } = useTranslator();
  const { data: study } = useGetStudySummaryQuery(studyId, { skip: !studyId });
  const limitsQuery = useGetStudyLimitsQuery(studyId, { skip: !studyId });
  // The last limits read failed (RTK keeps the error while a retry is pending): the cached end may be obsolete.
  const limitsFailed = limitsQuery.error !== undefined;
  const {
    data: dataCollectionSetting,
    isError: isDataCollectionError,
    isLoading: isDataCollectionLoading,
  } = useGetStudyDataCollectionSettingQuery(studyId, { skip: !studyId });
  const {
    data: participants = [],
    error: participantsError,
    isError: isParticipantsError,
    isFetching: isParticipantsFetching,
    isLoading: isParticipantsLoading,
    refetch: refetchParticipants,
  } = useGetStudyParticipantsQuery(studyId, { skip: !studyId });

  const enrolledCount = useMemo(
    () => participants.filter((p) => p.participationStatus === 'ENROLLED').length,
    [participants],
  );
  const modules = useMemo(() => (study?.modules ? Object.keys(study.modules) : []), [study?.modules]);

  // Counted per platform: Android and iOS sources are set separately, so one sum would hide which phones collect.
  const enabledSourceCount = (platform: CollectionPlatform) =>
    OFFERED_SOURCES[platform].filter((source) =>
      collectionSourceEnabled(source, dataCollectionSetting?.[platform]?.sources?.[source.value]),
    ).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {/* Getting data out is the reason most people open a study, so the Overview links to it. */}
        <Button asChild size="sm" variant="outline">
          <Link to={`/studies/${encodeURIComponent(studyId)}/downloads`}>
            <Download className="mr-1.5 h-4 w-4" />
            {t('study_details.download_data')}
          </Link>
        </Button>
      </div>

      {/* One casing for the whole row: the platform cards name iOS, which the eyebrow's uppercase would print as IOS. */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {/* A pending or failed fetch must not render as 0: for a study with participants
            that is a wrong number, not a placeholder. */}
        <StatCard
          casing="natural"
          label={t('study_details.total_participants')}
          tone="default"
          value={statValue(isParticipantsLoading, isParticipantsError, participants.length)}
        />
        <StatCard
          casing="natural"
          label={t('study_details.enrolled')}
          value={statValue(isParticipantsLoading, isParticipantsError, enrolledCount)}
        />
        {COLLECTION_PLATFORM_ORDER.map((platform) => (
          <StatCard
            casing="natural"
            key={platform}
            label={t(SOURCES_ON_KEYS[platform])}
            value={statValue(isDataCollectionLoading, isDataCollectionError, enabledSourceCount(platform))}
          />
        ))}
      </div>

      <UploadRefusalNotice studyId={studyId} />

      <QuarantinedRowsNotice studyId={studyId} />

      {isParticipantsError && (
        <StatePanel
          className="max-w-none"
          description={getErrorMessage(participantsError, t('study_details.participants_error_fallback'))}
          eyebrow={t('common.error')}
          icon={<CircleAlert className="h-5 w-5" />}
          isRetrying={isParticipantsFetching}
          onRetry={() =>
            refetchParticipants()
              .unwrap()
              .catch(() => undefined)
          }
          title={t('study_details.participants_error_title')}
          tone="destructive"
        />
      )}

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{t('study_details.study_information')}</CardTitle>
          </CardHeader>
          <CardContent spacing={4} size="small">
            <DetailField label={t('study_details.study_id')}>
              <div className="flex items-center gap-2">
                <code translate="no" className="rounded bg-muted px-2 py-1 font-mono text-xs">
                  {studyId}
                </code>
                <CopyButton size="icon-xs" value={studyId} variant="ghost-muted" />
              </div>
            </DetailField>
            {study?.group && <DetailField label={t('study_details.group')}>{study.group}</DetailField>}
            <DetailField label={t('study_details.contact')}>
              <div className="flex items-center gap-2">
                <Mail className="h-3.5 w-3.5 text-muted-foreground" />
                <span>{study?.contact || t('common.not_set')}</span>
              </div>
              {study?.phoneNumber && (
                <div className="mt-1 flex items-center gap-2">
                  <Phone className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>{study.phoneNumber}</span>
                </div>
              )}
            </DetailField>
            <DetailField label={t('study_details.capabilities')}>
              <div className="flex flex-wrap gap-1.5">
                {STUDY_FEATURES.map(({ label, value }) => (
                  <Badge
                    casing="natural"
                    key={value}
                    title={t(CAPABILITY_COPY_KEYS[value] ?? 'study_details.capability_default')}
                    variant={modules.includes(value) ? 'success' : 'muted'}
                  >
                    {translateCatalog(t, 'feature', value, label)}
                  </Badge>
                ))}
              </div>
            </DetailField>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle layout="icon">
              <Calendar className="h-4 w-4 text-primary" />
              {t('study_details.timeline')}
            </CardTitle>
          </CardHeader>
          <CardContent spacing={3} size="small">
            <TimelineRow
              label={t('study_details.started')}
              value={study?.startedAt ? formatDisplayDate(study.startedAt) : t('common.na')}
            />
            <TimelineRow
              label={t('study_details.ends')}
              value={limitsFailed ? t('study_details.end_unavailable') : studyEndLabel(limitsQuery.data, t)}
            />
            {limitsFailed && (
              <Button
                disabled={limitsQuery.isFetching}
                onClick={() => void limitsQuery.refetch()}
                size="sm"
                variant="outline"
              >
                {t('common.try_again')}
              </Button>
            )}
            <TimelineRow
              label={t('study_details.created')}
              value={study?.createdAt ? formatDisplayDate(study.createdAt) : t('common.na')}
              withBorder
            />
            {study?.updatedAt && (
              <TimelineRow label={t('study_details.updated')} value={formatDisplayDate(study.updatedAt)} />
            )}
          </CardContent>
        </Card>
      </div>

      <CollectionSourcesPanel
        isError={isDataCollectionError}
        isLoading={isDataCollectionLoading}
        setting={dataCollectionSetting}
      />
    </div>
  );
}
