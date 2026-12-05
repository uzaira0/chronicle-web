import { type Translator, useTranslator } from '@/i18n';
import { formatDisplayDate, formatDisplayDateTime, parseDisplayDate, studyNow } from '@/lib/format';
import type { ParticipantStats } from '@/state/study-operations-api';

const IDLE_AFTER_DAYS = { days: 1, entries: 8 };

type ActivityStream = {
  days: number;
  first: string | null | undefined;
  label: string;
  last: string | null | undefined;
  lastObservation?: string | null | undefined;
  lastObservationLabel?: string;
  unit: 'days' | 'entries';
};

function daysSince(value: string | null | undefined, now: number | undefined): number | null {
  if (!value || now === undefined) return null;
  const then = parseDisplayDate(value).getTime();
  if (Number.isNaN(then)) return null;
  return Math.floor((now - then) / 86_400_000);
}

/**
 * One activity column for every platform. A participant reports on one platform, so a per-platform grid would be mostly empty.
 * Each participant shows only the streams that have data, and a stream with no recent
 * upload is called out.
 */
const UNIT_KEYS = {
  days: { one: 'activity_cell.day', other: 'activity_cell.days' },
  entries: { one: 'activity_cell.entry', other: 'activity_cell.entries' },
} as const;

function streamCount({ days, unit }: ActivityStream, t: Translator['t']): string {
  if (unit === 'days' && days === 0) return t('activity_cell.local_days_unknown');
  return `${days} ${t(days === 1 ? UNIT_KEYS[unit].one : UNIT_KEYS[unit].other)}`;
}

export function ParticipantActivityCell({
  clockOriginMs,
  hasTud,
  ps,
}: {
  clockOriginMs?: number | undefined;
  hasTud: boolean;
  ps?: ParticipantStats | undefined;
}) {
  const { t } = useTranslator();
  const now = clockOriginMs === undefined ? undefined : studyNow(clockOriginMs).getTime();
  const streams: ActivityStream[] = [
    {
      label: t('common.android'),
      unit: 'days' as const,
      days: ps?.androidUniqueDates.length ?? 0,
      first: ps?.androidFirstDate,
      last: ps?.androidLastPing,
      lastObservation: ps?.androidLastDate,
    },
    {
      label: t('common.ios'),
      unit: 'days' as const,
      days: ps?.iosUniqueDates.length ?? 0,
      first: ps?.iosFirstDate,
      last: ps?.iosLastPing,
      lastObservation: ps?.iosLastDate,
      lastObservationLabel: 'activity_cell.last_readout',
    },
    ...(hasTud
      ? [
          {
            label: t('activity_cell.diary'),
            unit: 'entries' as const,
            days: ps?.tudUniqueDates.length ?? 0,
            first: ps?.tudFirstDate,
            last: ps?.tudLastDate,
          },
        ]
      : []),
  ].filter((stream) => stream.days > 0 || stream.first || stream.last || stream.lastObservation);

  if (streams.length === 0) {
    return <span className="text-xs text-muted-foreground">{t('activity_cell.no_data')}</span>;
  }

  return (
    <div className="space-y-0.5">
      {streams.map((stream) => {
        const idle = daysSince(stream.last, now);
        const stale = idle !== null && idle >= IDLE_AFTER_DAYS[stream.unit];
        return (
          <div className="flex flex-wrap items-baseline gap-2 text-xs lg:flex-nowrap" key={stream.label}>
            <span className="w-14 shrink-0 font-medium">{stream.label}</span>
            <span className="w-20 shrink-0 tabular-nums text-muted-foreground">{streamCount(stream, t)}</span>
            <span
              className={`min-w-32 ${stale ? 'text-warning' : 'text-muted-foreground'}`}
              title={
                stream.last ? t('activity_cell.last_upload', { time: formatDisplayDateTime(stream.last) }) : undefined
              }
            >
              {stream.first ? formatDisplayDate(stream.first) : '?'}
              {' → '}
              {stream.last ? formatDisplayDate(stream.last) : '?'}
              {stale ? ` ${t('activity_cell.idle', { days: String(idle) })}` : ''}
              {stream.lastObservation && (
                <span className="block text-muted-foreground">
                  {t(stream.lastObservationLabel ?? 'activity_cell.last_observation', {
                    date: formatDisplayDate(stream.lastObservation),
                  })}
                </span>
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}
