import { CircleAlert, RefreshCcw, ShieldAlert } from 'lucide-react';
import { useMemo } from 'react';
import { Link, useParams } from 'react-router';

import { MissingStudyIdPanel } from '@/components/missing-study-id-panel';
import { SectionHeader } from '@/components/section-header';
import { StatePanel, TableSkeleton } from '@/components/state-panel';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useTranslator } from '@/i18n';
import { getErrorMessage } from '@/lib/errors';
import { useListSearchParams } from '@/lib/use-list-search-params';
import {
  type ComplianceViolationsMap,
  useGetComplianceViolationsQuery,
  useGetStudySummaryQuery,
} from '@/state/study-operations-api';

function getViolationVariant(reason: string) {
  switch (reason) {
    case 'NO_DATA_UPLOADED':
      return 'destructive';
    case 'NO_RECENT_DATA_UPLOADED':
      return 'warning';
    case 'NOT_ENROLLED':
      return 'outline';
    default:
      return 'muted';
  }
}

const REASON_KEYS: Record<string, string> = {
  NO_DATA_UPLOADED: 'compliance.reason_no_data',
  NO_RECENT_DATA_UPLOADED: 'compliance.reason_no_recent',
  NOT_ENROLLED: 'compliance.reason_not_enrolled',
};

type FlatViolation = { description?: string; participantId: string; reason: string };

const COMPLIANCE_PAGE_SIZE = 50;

function flattenComplianceViolations(studyId: string, complianceMap: ComplianceViolationsMap): FlatViolation[] {
  if (!studyId) return [];
  const participantViolations = complianceMap[studyId];
  if (!participantViolations) return [];

  const result: FlatViolation[] = [];
  for (const [participantId, pViolations] of Object.entries(participantViolations)) {
    if (!Array.isArray(pViolations)) continue;
    for (const violation of pViolations) {
      result.push({ ...violation, participantId });
    }
  }
  return result;
}

function violationKey(violation: FlatViolation): string {
  return [violation.participantId, violation.reason, violation.description ?? ''].join(':');
}

export function StudyCompliancePage() {
  const { studyId = '' } = useParams<{ studyId: string }>();
  const { t } = useTranslator();
  const { data: study } = useGetStudySummaryQuery(studyId, { skip: !studyId });
  const notification = study?.settings?.Notifications;
  const {
    data: complianceMap = {},
    error,
    isError,
    isLoading,
    refetch,
    isFetching,
  } = useGetComplianceViolationsQuery(studyId, {
    skip: !studyId,
    refetchOnMountOrArgChange: 60,
    pollingInterval: 300_000,
    skipPollingIfUnfocused: true,
  });

  const violations = useMemo(() => flattenComplianceViolations(studyId, complianceMap), [complianceMap, studyId]);
  const { page, showMore } = useListSearchParams(['participantId'], 'participantId');
  const visibleCount = page * COMPLIANCE_PAGE_SIZE;

  if (!studyId) {
    return <MissingStudyIdPanel section={t('compliance.section')} />;
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        size="compact"
        actions={
          <Button
            disabled={isFetching}
            onClick={() => {
              refetch()
                .unwrap()
                .catch(() => {
                  // The query hook owns and renders refresh failures.
                });
            }}
            variant="outline"
          >
            <RefreshCcw className={`mr-2 h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} />
            {t('common.refresh')}
          </Button>
        }
        description={t('compliance.description')}
        eyebrow={t('compliance.eyebrow')}
        icon={<ShieldAlert className="h-3.5 w-3.5" />}
        title={t('compliance.title', { name: study?.title || studyId })}
      />

      {study && (
        <p className="text-sm text-muted-foreground">
          {t(
            !notification?.notifyResearchers
              ? 'compliance.sms_disabled'
              : notification.researcherPhoneNumbers?.split(',').some((number) => number.trim())
                ? 'compliance.sms_host_required'
                : 'compliance.sms_recipients_required',
          )}
        </p>
      )}

      {isLoading ? (
        <TableSkeleton label={t('compliance.loading_title')} />
      ) : isError ? (
        <StatePanel
          className="max-w-none"
          description={getErrorMessage(error, t('compliance.load_error_fallback'))}
          eyebrow={t('common.error')}
          icon={<CircleAlert className="h-5 w-5" />}
          title={t('compliance.load_error_title')}
          tone="destructive"
        />
      ) : (
        <Card>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('common.participant_id')}</TableHead>
                <TableHead>{t('compliance.col_reason')}</TableHead>
                <TableHead>{t('common.description')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {violations.length === 0 ? (
                <TableRow>
                  <TableCell tone="muted" className="h-24 text-center" colSpan={3}>
                    {t('compliance.none')}
                  </TableCell>
                </TableRow>
              ) : (
                violations.slice(0, visibleCount).map((violation) => (
                  <TableRow key={violationKey(violation)}>
                    <TableCell weight="medium" translate="no">
                      <Link
                        className="underline underline-offset-4"
                        to={`/studies/${encodeURIComponent(studyId)}/participants?${new URLSearchParams({ q: violation.participantId })}`}
                      >
                        {violation.participantId}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <Badge variant={getViolationVariant(violation.reason)}>
                        {REASON_KEYS[violation.reason]
                          ? t(REASON_KEYS[violation.reason] ?? '')
                          : violation.reason.replace(/_/g, ' ')}
                      </Badge>
                    </TableCell>
                    <TableCell tone="muted" className="max-w-md">
                      {violation.description}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          {violations.length > visibleCount && (
            <div className="flex justify-center border-t border-border p-3">
              <Button onClick={showMore} variant="outline">
                {t('compliance.show_more', {
                  hidden: String(violations.length - visibleCount),
                  step: String(Math.min(COMPLIANCE_PAGE_SIZE, violations.length - visibleCount)),
                })}
              </Button>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
