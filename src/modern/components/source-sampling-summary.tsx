import { useTranslator } from '@/i18n';
import type { CollectionSourceDescriptor, StoredSourceSetting } from '@/lib/study-constants';

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function policy(stored: StoredSourceSetting | undefined, field: string): Record<string, unknown> {
  const value = stored?.[field];
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function NotConfigured() {
  const { t } = useTranslator();
  return <p className="text-xs text-muted-foreground">{t('sensors_card.not_configured')}</p>;
}

/**
 * An Android sensor's sampling cadence, reported only where the study actually configured it.
 *
 * Absent fields show as not configured, never as a default a researcher could mistake for
 * a real setting. `samplingRateHz: 0` stays 0, and no idle time is printed when the active
 * window exceeds the period.
 */
function CadenceSummary({ settings }: { settings: Record<string, unknown> }) {
  const { t } = useTranslator();
  const rate = settings.samplingRateHz;
  const active = settings.dutyCycleActiveSeconds;
  const period = settings.dutyCyclePeriodSeconds;
  const hasRate = finite(rate);
  const hasDutyCycle = finite(active) && finite(period);
  if (!hasRate && !hasDutyCycle) return <NotConfigured />;
  return (
    <p className="text-xs text-muted-foreground">
      {hasRate && <strong className="text-foreground">{t('sensors_card.hz', { rate: String(rate) })}</strong>}
      {hasRate && hasDutyCycle && ' · '}
      {/* Reported as active-in-period rather than active/idle: idle is only meaningful when
          the period exceeds the active window, and neither field is guaranteed to be set. */}
      {hasDutyCycle && (
        <>
          <strong className="text-foreground">{String(active)}s</strong> {t('sensors_card.cycle_active')}{' '}
          <strong className="text-foreground">{String(period)}s</strong> {t('sensors_card.cycle_suffix')}
        </>
      )}
    </p>
  );
}

/** The sampling a physical-telemetry source runs with, read from the stored entry of its own platform. */
export function SourceSamplingSummary({
  source,
  stored,
}: {
  source: CollectionSourceDescriptor;
  stored: StoredSourceSetting | undefined;
}) {
  const { t } = useTranslator();
  const options = source.options as readonly string[];
  if (source.platform === 'android' && source.sensorSampling === 'onChange') {
    return <p className="text-xs text-muted-foreground">{t('sensors_card.on_change')}</p>;
  }
  if (options.includes('sensorPolicy')) return <CadenceSummary settings={policy(stored, 'sensorPolicy')} />;
  if (options.includes('pedometerPolicy')) {
    const seconds = policy(stored, 'pedometerPolicy').binSeconds;
    return finite(seconds) ? (
      <p className="text-xs text-muted-foreground">{t('sensors_card.bin', { seconds: String(seconds) })}</p>
    ) : (
      <NotConfigured />
    );
  }
  if (options.includes('soundClassificationPolicy')) {
    const { windowSeconds, periodSeconds } = policy(stored, 'soundClassificationPolicy');
    return finite(windowSeconds) && finite(periodSeconds) ? (
      <p className="text-xs text-muted-foreground">
        {t('sensors_card.sound_window', { window: String(windowSeconds), period: String(periodSeconds) })}
      </p>
    ) : (
      <NotConfigured />
    );
  }
  return null;
}
