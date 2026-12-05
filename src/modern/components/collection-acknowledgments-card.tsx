import { Card } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { buildName, platformName, sourceName, useTranslator } from '@/i18n';
import type { Translator } from '@/i18n/translator';
import { formatDisplayDateTime } from '@/lib/format';
import type { CollectionAcknowledgmentEntry } from '@/state/study-operations-api';

const TRIGGER_KEYS: Record<NonNullable<CollectionAcknowledgmentEntry['trigger']>, string> = {
  ENROLLMENT: 'settings_audit.trigger_enrollment',
  PARTICIPANT_TOGGLE: 'settings_audit.trigger_self_toggle',
  SETTINGS_CHANGE: 'settings_audit.trigger_settings_change',
  WITHDRAWAL: 'settings_audit.trigger_withdrawal',
};

/** One entry's source names; every id in an entry belongs to its platform, so no platform prefix is needed. */
function names(t: Translator['t'], ids: readonly string[] | undefined): string {
  return ids?.length ? ids.map((id) => sourceName(t, id)).join(', ') : '—';
}

export function AcknowledgmentsCard({ entries }: { entries: CollectionAcknowledgmentEntry[] }) {
  const { t } = useTranslator();
  return (
    <Card variant="table">
      <div className="border-b border-border px-4 py-3">
        <h2 className="text-sm font-semibold">{t('settings_audit.consent_title')}</h2>
        <p className="text-xs text-muted-foreground">{t('settings_audit.consent_description')}</p>
      </div>
      <Table aria-label={t('settings_audit.consent_title')} mobileLayout="stacked" role="table">
        <TableHeader className="max-lg:sr-only" role="rowgroup">
          <TableRow role="row">
            <TableHead className="w-45" role="columnheader">
              {t('settings_audit.col_recorded')}
            </TableHead>
            <TableHead role="columnheader">{t('settings_audit.col_participant')}</TableHead>
            <TableHead role="columnheader">{t('settings_audit.col_phone_app')}</TableHead>
            <TableHead role="columnheader">{t('settings_audit.col_accepted')}</TableHead>
            <TableHead role="columnheader">{t('settings_audit.col_declined')}</TableHead>
            <TableHead role="columnheader">{t('settings_audit.col_unavailable')}</TableHead>
            <TableHead className="w-35" role="columnheader">
              {t('settings_audit.col_trigger')}
            </TableHead>
            <TableHead className="w-40" role="columnheader">
              {t('settings_audit.col_device')}
            </TableHead>
            <TableHead role="columnheader">{t('settings_audit.col_app_version')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody role="rowgroup">
          {entries.length === 0 ? (
            <TableRow role="row">
              <TableCell tone="muted" className="h-24 text-center" colSpan={9} role="cell">
                {t('settings_audit.no_consent')}
              </TableCell>
            </TableRow>
          ) : (
            entries.map((entry) => (
              <TableRow key={entry.id} role="row">
                <TableCell
                  size="small"
                  weight="medium"
                  className="lg:whitespace-nowrap"
                  mobileLabel={t('settings_audit.col_recorded')}
                  role="cell"
                >
                  {formatDisplayDateTime(entry.recordedAt)}
                </TableCell>
                <TableCell mobileLabel={t('settings_audit.col_participant')} role="cell" translate="no">
                  <span>{entry.participantId}</span>
                </TableCell>
                <TableCell data-platform={entry.platform} mobileLabel={t('settings_audit.col_phone_app')} role="cell">
                  <span className="block">{platformName(t, entry.platform)}</span>
                  <span className="block text-xs text-muted-foreground">
                    {buildName(t, entry.platform, entry.build)}
                  </span>
                </TableCell>
                <TableCell mobileLabel={t('settings_audit.col_accepted')} role="cell">
                  {names(t, entry.acknowledgedSources)}
                </TableCell>
                <TableCell mobileLabel={t('settings_audit.col_declined')} role="cell" tone="muted">
                  {names(t, entry.declinedSources)}
                </TableCell>
                <TableCell mobileLabel={t('settings_audit.col_unavailable')} role="cell" tone="muted">
                  {names(t, entry.unavailableSources)}
                </TableCell>
                <TableCell mobileLabel={t('settings_audit.col_trigger')} role="cell" size="small">
                  {t(TRIGGER_KEYS[entry.trigger ?? 'ENROLLMENT'])}
                </TableCell>
                <TableCell mobileLabel={t('settings_audit.col_device')} role="cell" size="small" tone="muted">
                  {entry.sourceRandomDeviceId}
                </TableCell>
                <TableCell mobileLabel={t('settings_audit.col_app_version')} role="cell" translate="no">
                  <span>{entry.appVersion ?? '—'}</span>
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </Card>
  );
}
