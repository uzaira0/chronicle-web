import { ChevronDown, ChevronUp, CircleAlert, History } from 'lucide-react';
import { Fragment, useCallback, useState } from 'react';
import { useParams } from 'react-router';

import { ApiKeysPanel } from '@/components/api-keys-panel';
import { AcknowledgmentsCard } from '@/components/collection-acknowledgments-card';
import { MissingStudyIdPanel } from '@/components/missing-study-id-panel';
import { SectionHeader } from '@/components/section-header';
import { StatePanel, TableSkeleton } from '@/components/state-panel';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { StudySettingType } from '@/generated/chronicle-contracts';
import { moduleNames, type Translator, useTranslator } from '@/i18n';
import { getErrorMessage } from '@/lib/errors';
import { formatDisplayDateTime } from '@/lib/format';
import {
  type StudySettingsAuditEntry,
  useGetStudyCollectionAcknowledgmentsQuery,
  useGetStudySettingsAuditQuery,
  useGetStudySummaryQuery,
} from '@/state/study-operations-api';

const SETTING_LABELS = {
  AppUsageSurvey: 'settings_audit.setting_app_usage_survey',
  DataCollection: 'settings_audit.setting_data_collection',
  Notifications: 'settings_audit.setting_notifications',
  ParticipantPolicy: 'settings_audit.setting_participant_policy',
  Survey: 'settings_audit.setting_survey',
  TimeUseDiary: 'settings_audit.setting_time_use_diary',
  Withdrawal: 'settings_audit.setting_withdrawal',
} as const satisfies Record<StudySettingType, string>;

function settingLabel(settingKey: string, t: Translator['t']): string {
  return Object.hasOwn(SETTING_LABELS, settingKey) ? t(SETTING_LABELS[settingKey as StudySettingType]) : settingKey;
}

const MODULE_CHANGE_LABELS = {
  added: 'settings_audit.modules_added_disabled',
  disabled: 'settings_audit.modules_disabled',
  enabled: 'settings_audit.modules_enabled',
  reconfigured: 'settings_audit.modules_reconfigured',
  removed: 'settings_audit.modules_removed',
} as const;
type ModuleChange = keyof typeof MODULE_CHANGE_LABELS;
type ModuleConfig = { enabled?: unknown } | undefined;

function collectionModules(value: unknown): Record<string, ModuleConfig> | null {
  const modules = value && typeof value === 'object' && 'modules' in value ? value.modules : null;
  return modules && typeof modules === 'object' ? (modules as Record<string, ModuleConfig>) : null;
}

/** Classified as StudySettingsAuditService.describeModuleChange does for the stored English summary. */
function moduleChange(before: ModuleConfig, after: ModuleConfig): ModuleChange {
  if (!before) return after?.enabled === true ? 'enabled' : 'added';
  if (!after) return 'removed';
  if (before.enabled === false && after.enabled === true) return 'enabled';
  if (before.enabled === true && after.enabled === false) return 'disabled';
  return 'reconfigured';
}

/**
 * The change in the language on screen, rebuilt from the recorded values: the server stores its summary in
 * English, since audit records keep one language.
 */
function changeSummary(entry: StudySettingsAuditEntry, t: Translator['t']): string {
  if (entry.beforeValue == null) return t('settings_audit.summary_first');
  const before = collectionModules(entry.beforeValue);
  const after = collectionModules(entry.afterValue);
  if (entry.settingKey !== 'DataCollection' || !before || !after) return t('settings_audit.summary_updated');
  const changes = new Map<ModuleChange, string[]>();
  for (const id of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
    if (JSON.stringify(before[id]) === JSON.stringify(after[id])) continue;
    const change = moduleChange(before[id], after[id]);
    changes.set(change, [...(changes.get(change) ?? []), id]);
  }
  if (changes.size === 0) return t('settings_audit.summary_updated');
  return [...changes]
    .map(([change, ids]) => t(MODULE_CHANGE_LABELS[change], { modules: moduleNames(t, ids) }))
    .join('; ');
}

function SettingsAuditEntryRows({
  entry,
  expandedRow,
  toggleRow,
}: {
  entry: StudySettingsAuditEntry;
  expandedRow: string | null;
  toggleRow: (id: string) => void;
}) {
  const isExpanded = expandedRow === entry.id;
  const { t } = useTranslator();
  const setting = settingLabel(entry.settingKey, t);
  return (
    <Fragment>
      <TableRow variant="lazy">
        <TableCell size="small" weight="medium" className="whitespace-nowrap">
          {formatDisplayDateTime(entry.changedAt)}
        </TableCell>
        <TableCell>{entry.changedBy}</TableCell>
        <TableCell weight="semibold">{setting}</TableCell>
        <TableCell>{changeSummary(entry, t)}</TableCell>
        <TableCell>
          <Button
            aria-expanded={isExpanded}
            aria-label={t('settings_audit.toggle_details', { setting })}
            onClick={() => toggleRow(entry.id)}
            size="icon"
            variant="ghost"
          >
            {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </Button>
        </TableCell>
      </TableRow>
      {isExpanded && (
        <TableRow variant="detail">
          <TableCell colSpan={5}>
            <div className="grid grid-cols-2 gap-4 p-4">
              <div className="space-y-2">
                <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  {t('settings_audit.before')}
                </span>
                <pre className="max-h-75 overflow-auto rounded-md bg-muted p-3 text-3xs leading-relaxed">
                  {entry.beforeValue != null ? JSON.stringify(entry.beforeValue, null, 2) : t('common.none_paren')}
                </pre>
              </div>
              <div className="space-y-2">
                <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  {t('settings_audit.after')}
                </span>
                <pre className="max-h-75 overflow-auto rounded-md bg-muted p-3 text-3xs leading-relaxed">
                  {JSON.stringify(entry.afterValue, null, 2)}
                </pre>
              </div>
            </div>
          </TableCell>
        </TableRow>
      )}
    </Fragment>
  );
}

const AUDIT_PAGE_SIZE = 100;

export function StudySettingsAuditPage() {
  const { studyId = '' } = useParams<{ studyId: string }>();
  const { t } = useTranslator();
  const { data: study } = useGetStudySummaryQuery(studyId, { skip: !studyId });
  const {
    data: auditEntries = [],
    error,
    isError,
    isFetching,
    isLoading,
    refetch,
  } = useGetStudySettingsAuditQuery({ studyId }, { skip: !studyId });
  const acknowledgmentsQuery = useGetStudyCollectionAcknowledgmentsQuery({ studyId }, { skip: !studyId });

  const [expandedRow, setExpandedRow] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(AUDIT_PAGE_SIZE);

  const toggleRow = useCallback((id: string) => {
    setExpandedRow((prev) => (prev === id ? null : id));
  }, []);

  if (!studyId) {
    return <MissingStudyIdPanel section={t('settings_audit.section')} />;
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        size="compact"
        description={t('settings_audit.description')}
        eyebrow={t('settings_audit.eyebrow')}
        icon={<History className="h-3.5 w-3.5" />}
        title={t('settings_audit.title', { name: study?.title || studyId })}
      />

      {isLoading ? (
        <TableSkeleton label={t('settings_audit.loading_title')} />
      ) : isError ? (
        <StatePanel
          className="max-w-none"
          description={getErrorMessage(error, t('settings_audit.load_error_fallback'))}
          eyebrow={t('common.error')}
          icon={<CircleAlert className="h-5 w-5" />}
          isRetrying={isFetching}
          onRetry={() =>
            refetch()
              .unwrap()
              .catch(() => undefined)
          }
          title={t('settings_audit.load_error_title')}
          tone="destructive"
        />
      ) : (
        <Card>
          <Table aria-label={t('settings_audit.section')}>
            <TableHeader>
              <TableRow>
                <TableHead className="w-45">{t('settings_audit.col_timestamp')}</TableHead>
                <TableHead>{t('settings_audit.col_changed_by')}</TableHead>
                <TableHead>{t('settings_audit.col_setting')}</TableHead>
                <TableHead>{t('settings_audit.col_summary')}</TableHead>
                <TableHead className="w-10"></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {auditEntries.length === 0 ? (
                <TableRow>
                  <TableCell tone="muted" className="h-24 text-center" colSpan={5}>
                    {t('settings_audit.no_changes')}
                  </TableCell>
                </TableRow>
              ) : (
                auditEntries
                  .slice(0, visibleCount)
                  .map((entry) => (
                    <SettingsAuditEntryRows
                      entry={entry}
                      expandedRow={expandedRow}
                      key={entry.id}
                      toggleRow={toggleRow}
                    />
                  ))
              )}
            </TableBody>
          </Table>
          {auditEntries.length > visibleCount && (
            <div className="flex justify-center border-t border-border p-3">
              <Button onClick={() => setVisibleCount((count) => count + AUDIT_PAGE_SIZE)} variant="outline">
                {t('settings_audit.show_more', { hidden: auditEntries.length - visibleCount, step: AUDIT_PAGE_SIZE })}
              </Button>
            </div>
          )}
        </Card>
      )}

      {acknowledgmentsQuery.isError ? (
        <StatePanel
          description={getErrorMessage(acknowledgmentsQuery.error, t('settings_audit.consent_failed'))}
          title={t('common.request_failed')}
          icon={<CircleAlert className="h-5 w-5" />}
          onRetry={() => void acknowledgmentsQuery.refetch()}
          tone="destructive"
        />
      ) : acknowledgmentsQuery.isLoading ? (
        <TableSkeleton label={t('common.loading')} />
      ) : (
        <AcknowledgmentsCard entries={acknowledgmentsQuery.data ?? []} />
      )}

      <ApiKeysPanel studyId={studyId} />
    </div>
  );
}
