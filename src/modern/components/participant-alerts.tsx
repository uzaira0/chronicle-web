import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ANDROID_SENSOR_MAPPINGS } from '@/generated/chronicle-contracts';
import { sourceDisplayName, useTranslator } from '@/i18n';
import { getErrorMessage } from '@/lib/errors';
import { formatDisplayDate, formatDisplayDateTime } from '@/lib/format';
import { useSearchParamsUpdate } from '@/lib/use-list-search-params';
import {
  type ParticipantAlertPage,
  useChangeParticipantAlertMutation,
  useGetStudyApiKeyScopesQuery,
} from '@/state/study-operations-api';

const ALERT_KINDS = new Map([
  ['NO_DATA', 'compliance.alert_no_data'],
  ['NOT_ENROLLED', 'compliance.reason_not_enrolled'],
  ['LOW_VOLUME', 'compliance.alert_low_volume'],
  ['GAP', 'compliance.alert_gap'],
  ['CLOCK_SKEW', 'compliance.alert_clock_skew'],
  ['REJECTED_RECORDS', 'compliance.alert_rejected'],
  ['PHONE_LOSSES', 'compliance.alert_losses'],
  ['USAGE_HISTORY_EXPIRED', 'compliance.alert_expired'],
  ['NON_FINITE_VALUES', 'compliance.alert_non_finite'],
  ['CONSTANT_VALUES', 'compliance.alert_constant'],
  ['SERVER_UPDATE_REQUIRED', 'compliance.alert_server_update'],
  ['UPLOAD_REQUEST_REFUSED', 'compliance.alert_upload_refused'],
]);

type AlertItem = ParticipantAlertPage['participants'][number]['alerts'][number];

const COUNT_REASONS = new Map([
  ['refused', 'compliance.count_refused'],
  ['dropped', 'compliance.count_dropped'],
  ['deleted', 'compliance.count_deleted'],
  ['expired', 'compliance.count_expired'],
]);

function observedLabel(alert: AlertItem) {
  if (alert.kind === 'GAP' || alert.kind === 'CLOCK_SKEW') return 'compliance.observed_seconds';
  if (alert.kind === 'NON_FINITE_VALUES') return 'compliance.observed_values';
  if (
    alert.kind === 'CONSTANT_VALUES' ||
    ANDROID_SENSOR_MAPPINGS.some((sensor) => sensor.collectionSource === alert.source)
  )
    return 'compliance.observed_bursts';
  return 'compliance.observed_records';
}

// Keep server-provided precision, including counts above Number.MAX_SAFE_INTEGER.
function decimal(value: string) {
  return value.includes('.') ? value.replace(/0+$/, '').replace(/[.]$/, '') : value;
}

type AlertDetail = NonNullable<AlertItem['details']>[number];

/** One device's refused uploads: which phone and app build, what the server answered, and how to find it in the log. */
function RefusalDetail({ detail }: { detail: AlertDetail }) {
  const { t } = useTranslator();
  const unknown = t('compliance.refusal_unknown');
  return (
    <div className="wrap-anywhere text-xs">
      <div>
        {t('compliance.refusal_device', { device: detail.device ?? unknown, build: detail.appBuild ?? unknown })}
      </div>
      {detail.minServerRelease && (
        <div>
          {t('compliance.refusal_needs_release', {
            required: detail.minServerRelease,
            current: detail.serverRelease ?? unknown,
          })}
        </div>
      )}
      {detail.route && (
        <div>
          {t('compliance.refusal_route', {
            route: detail.route,
            code: detail.code ?? unknown,
            errorId: detail.errorId ?? unknown,
          })}
        </div>
      )}
      {detail.first && detail.last && (
        <div>
          {t('compliance.refusal_times', {
            first: formatDisplayDateTime(detail.first),
            last: formatDisplayDateTime(detail.last),
            count: detail.occurrenceCount ?? '1',
          })}
        </div>
      )}
    </div>
  );
}

function AlertDetails({ alert }: { alert: AlertItem }) {
  const { t } = useTranslator();
  return alert.details?.map((detail) => {
    if (detail.device) return <RefusalDetail detail={detail} key={JSON.stringify(detail)} />;
    const reason = detail.reason && COUNT_REASONS.get(detail.reason);
    return (
      <div key={JSON.stringify(detail)} className="text-xs tabular-nums">
        {detail.day && <span>{formatDisplayDate(detail.day)} · </span>}
        {detail.observed && detail.threshold && (
          <span>{t(observedLabel(alert), { value: decimal(detail.observed), limit: decimal(detail.threshold) })}</span>
        )}
        {detail.reason && detail.total && (
          <span>
            {reason ? t(reason) : detail.reason} · {detail.total}
          </span>
        )}
        {detail.since && <div>{t('compliance.waiting_since', { date: formatDisplayDateTime(detail.since) })}</div>}
        {detail.windowSeconds && <div>{t('compliance.window_seconds', { value: detail.windowSeconds })}</div>}
        {detail.first && detail.last && (
          <div>
            {t('compliance.uncovered', {
              first: formatDisplayDateTime(detail.first),
              last: formatDisplayDateTime(detail.last),
            })}
          </div>
        )}
        {detail.occurrenceCount && <div>{t('compliance.reports', { value: detail.occurrenceCount })}</div>}
      </div>
    );
  });
}

type Props = {
  studyId: string;
  page: ParticipantAlertPage;
  offset: number;
  limit: number;
  refreshing: boolean;
};

export function ParticipantAlerts({ studyId, page, offset, limit, refreshing }: Props) {
  const { t } = useTranslator();
  const [, updateParams] = useSearchParamsUpdate();
  const scopes = useGetStudyApiKeyScopesQuery(studyId, {
    skip: !page.participants.some((row) => row.alerts.length),
  });
  const canModify = !scopes.isError && scopes.currentData?.includes('WRITE');
  const [change, { isLoading, error }] = useChangeParticipantAlertMutation();
  const date = (value?: string | null) => (value ? formatDisplayDateTime(value) : t('compliance.never'));
  const next = page.nextOffset;

  return (
    <Card variant="table">
      {error && (
        <p role="alert" className="p-4 text-sm text-destructive">
          {getErrorMessage(error, t('compliance.alert_change_failed'))}
        </p>
      )}
      <Table aria-label={t('compliance.section')} mobileLayout="stacked" role="table">
        <TableHeader className="max-lg:sr-only" role="rowgroup">
          <TableRow role="row">
            <TableHead role="columnheader">{t('common.participant_id')}</TableHead>
            <TableHead role="columnheader">{t('compliance.last_data')}</TableHead>
            <TableHead role="columnheader">{t('compliance.last_contact')}</TableHead>
            <TableHead role="columnheader">{t('compliance.open_alerts')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody role="rowgroup">
          {!page.participants.length && (
            <TableRow role="row">
              <TableCell role="cell" colSpan={4} tone="muted" className="h-24 text-center">
                {t('compliance.empty_page')}
              </TableCell>
            </TableRow>
          )}
          {page.participants.map(({ participantId, lastDataAt, lastContactAt, alerts }) => (
            <TableRow role="row" key={participantId}>
              <TableCell
                role="cell"
                className="max-lg:col-span-2"
                weight="medium"
                mobileLabel={t('common.participant_id')}
              >
                <Link
                  className="break-all underline underline-offset-4"
                  translate="no"
                  to={`/studies/${encodeURIComponent(studyId)}/participants?${new URLSearchParams({ q: participantId })}`}
                >
                  {participantId}
                </Link>
              </TableCell>
              <TableCell role="cell" mobileLabel={t('compliance.last_data')}>
                {date(lastDataAt)}
              </TableCell>
              <TableCell role="cell" mobileLabel={t('compliance.last_contact')}>
                {date(lastContactAt)}
              </TableCell>
              <TableCell role="cell" className="max-lg:col-span-2" mobileLabel={t('compliance.open_alerts')}>
                {!alerts.length && <span className="text-muted-foreground">{t('compliance.no_open_alerts')}</span>}
                {alerts.map((alert) => {
                  const key = ALERT_KINDS.get(alert.kind);
                  const reason = key ? t(key) : alert.kind.replaceAll('_', ' ');
                  const source = alert.source ? sourceDisplayName(t, alert.source) : '';
                  return (
                    <div key={alert.alertId} className="space-y-1 py-1 not-first-of-type:border-t">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="warning" casing="natural">
                          {reason}
                        </Badge>
                        {source && <span className="font-medium">{source}</span>}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {t('compliance.alert_since', { date: date(alert.firstSeenAt) })}
                        {source && alert.lastDataAt && alert.kind !== 'NOT_ENROLLED' && (
                          <div>{t('compliance.source_data', { date: date(alert.lastDataAt) })}</div>
                        )}
                      </div>
                      <AlertDetails alert={alert} />
                      {alert.acknowledgedAt && (
                        <div className="text-xs">
                          {t('compliance.acknowledged', { date: date(alert.acknowledgedAt) })}
                        </div>
                      )}
                      {canModify && (
                        <div className="flex flex-wrap gap-2">
                          {(['acknowledge', 'clear'] as const).map((action) => {
                            if (action === 'acknowledge' && alert.acknowledgedAt) return null;
                            const label = action === 'clear' ? t('compliance.clear') : t('compliance.acknowledge');
                            return (
                              <Button
                                key={action}
                                size="sm"
                                variant="outline"
                                disabled={isLoading || refreshing}
                                onClick={() => void change({ studyId, alertId: alert.alertId, action })}
                              >
                                {label}
                                <span className="sr-only">
                                  {' '}
                                  {participantId} {reason} {source}
                                </span>
                              </Button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {(offset > 0 || next != null) && (
        <div className="flex justify-between gap-3 border-t border-border p-3">
          <Button
            variant="outline"
            disabled={!offset}
            onClick={() => updateParams({ offset: String(Math.max(0, offset - limit)) })}
          >
            {t('compliance.previous')}
          </Button>
          <Button variant="outline" disabled={next == null} onClick={() => updateParams({ offset: String(next) })}>
            {t('button_next')}
          </Button>
        </div>
      )}
    </Card>
  );
}
