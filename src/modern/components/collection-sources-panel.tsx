import { ChevronRight, ShieldCheck } from 'lucide-react';
import { useMemo } from 'react';
import { SourceSamplingSummary } from '@/components/source-sampling-summary';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ANDROID_COLLECTION_SOURCE, type CollectionPrivacyClass } from '@/generated/chronicle-contracts';
import { platformName, sourceBuilds, translateCatalog, useTranslator } from '@/i18n';
import type { Translator } from '@/i18n/translator';
import {
  COLLECTION_PLATFORM_ORDER,
  type CollectionPlatform,
  type CollectionSourceDescriptor,
  healthConnectRecordTypeLabel,
  OFFERED_SOURCES,
  privacyClassLabel,
  type StoredSourceSetting,
} from '@/lib/study-constants';
import { sourceDraft, sourceDraftsFromSetting, sourceEnabledInForm } from '@/lib/study-form-helpers';
import type { AndroidSourceDraft, IosSourceDraft, SourceDraft, SourceDrafts } from '@/lib/study-form-model';
import { cn } from '@/lib/utils';
import type { DataCollectionSettingSummary } from '@/state/study-operations-api';

type CollectionSourcesPanelProps = {
  /** The settings request failed; nothing about enablement is known. */
  isError?: boolean;
  /** The settings request is still open; nothing about enablement is known yet. */
  isLoading?: boolean;
  setting: DataCollectionSettingSummary | undefined;
};

type ResolvedSource = {
  source: CollectionSourceDescriptor;
  draft: SourceDraft;
  stored: StoredSourceSetting | undefined;
  enabled: boolean;
  required: boolean;
};

/**
 * Study data-collection state per platform: each platform's count and (one click away) every source of that platform
 * with its state, builds and settings. Read through
 * the same adapter the form loads with, so an omitted source shows its ontology default exactly as the form would.
 */
export function CollectionSourcesPanel({ isError = false, isLoading = false, setting }: CollectionSourcesPanelProps) {
  const { t } = useTranslator();
  const drafts = useMemo(() => sourceDraftsFromSetting(setting), [setting]);

  // Absent settings are indistinguishable from settings that say "off", so while the request is open or after it
  // fails the panel must not claim "0 of N on" and list every source as not collected.
  if (isLoading || isError) {
    return (
      <Card>
        <CardHeader>
          <CardTitle layout="icon">
            <ShieldCheck className="h-4 w-4 text-primary" />
            {t('study_form.sources_legend')}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            {isLoading ? t('sources_panel.loading') : t('sources_panel.error')}
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle layout="icon">
          <ShieldCheck className="h-4 w-4 text-primary" />
          {t('study_form.sources_legend')}
        </CardTitle>
      </CardHeader>
      <CardContent spacing={5}>
        {COLLECTION_PLATFORM_ORDER.map((platform) => (
          <PlatformSummary drafts={drafts} key={platform} platform={platform} stored={setting?.[platform]?.sources} />
        ))}
        {/* Points at the existing header control rather than duplicating it here. */}
        <p className="text-xs text-muted-foreground">
          {t('sources_panel.set_under_before')} <strong>{t('sources_panel.set_under_link')}</strong>
          {t('sources_panel.set_under_after')}
        </p>
      </CardContent>
    </Card>
  );
}

function resolve(
  drafts: SourceDrafts,
  platform: CollectionPlatform,
  stored: Record<string, StoredSourceSetting> | undefined,
): ResolvedSource[] {
  return OFFERED_SOURCES[platform].map((source) => {
    const draft = sourceDraft({ sources: drafts }, source);
    const enabled = sourceEnabledInForm(source, draft);
    return { source, draft, stored: stored?.[source.value], enabled, required: enabled && draft.mode === 'required' };
  });
}

function PlatformSummary({
  drafts,
  platform,
  stored,
}: {
  drafts: SourceDrafts;
  platform: CollectionPlatform;
  stored: Record<string, StoredSourceSetting> | undefined;
}) {
  const { t } = useTranslator();
  const resolved = resolve(drafts, platform, stored);
  const active = resolved.filter((entry) => entry.enabled);
  const required = active.filter((entry) => entry.required);
  const name = platformName(t, platform);
  return (
    <section className="space-y-3 rounded-lg border border-border p-4" data-collection-platform={platform}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold">{name}</h4>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={active.length > 0 ? 'success' : 'muted'}>
            {t('sources_panel.active_count', { active: String(active.length), total: String(resolved.length) })}
          </Badge>
          {required.length > 0 && (
            <Badge variant="outline">{t('sources_panel.required_count', { count: String(required.length) })}</Badge>
          )}
        </div>
      </div>
      {platform === 'android' && <HealthConnectScope resolved={resolved} />}
      <SourceDetails platform={platform} resolved={resolved} />
    </section>
  );
}

function HealthConnectScope({ resolved }: { resolved: ResolvedSource[] }) {
  const { t } = useTranslator();
  const healthConnect = resolved.find(
    (entry) => entry.enabled && entry.source.value === ANDROID_COLLECTION_SOURCE.HEALTH_CONNECT,
  );
  if (!healthConnect) return null;
  const recordTypes = (healthConnect.draft as AndroidSourceDraft).healthConnectRecordTypes ?? [];
  return (
    <div className="rounded-lg border border-border bg-muted/30 px-4 py-3">
      {recordTypes.length > 0 ? (
        <>
          <p className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
            {t('sources_panel.hc_scope', { count: String(recordTypes.length) })}
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {recordTypes.map((recordType) => (
              <Badge casing="natural" key={recordType} variant="outline">
                {translateCatalog(t, 'health_connect', recordType, healthConnectRecordTypeLabel(recordType))}
              </Badge>
            ))}
          </div>
        </>
      ) : (
        <p className="text-sm text-destructive">{t('sources_panel.hc_none')}</p>
      )}
    </div>
  );
}

/**
 * The collection interval, the identification prompt threshold and whether the app keeps running with location.
 */
function settingSummary(t: Translator['t'], entry: ResolvedSource): string | null {
  if (!entry.enabled) return null;
  const options = entry.source.options as readonly string[];
  const draft = entry.draft as AndroidSourceDraft & IosSourceDraft;
  const parts = [
    options.includes('collectionCadence') && draft.intervalSeconds
      ? t('sources_panel.interval', { seconds: draft.intervalSeconds })
      : null,
    options.includes('userIdentificationPolicy') && draft.userIdentificationThresholdMinutes
      ? t('sources_panel.threshold', { minutes: draft.userIdentificationThresholdMinutes })
      : null,
    options.includes('keepRunningWithLocation')
      ? t(draft.keepRunningWithLocation ? 'sources_panel.keep_running_on' : 'sources_panel.keep_running_off')
      : null,
  ].filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join(' · ') : null;
}

function SourceDetails({ platform, resolved }: { platform: CollectionPlatform; resolved: ResolvedSource[] }) {
  const { t } = useTranslator();
  const groups = useMemo(() => {
    const byClass = new Map<CollectionPrivacyClass, ResolvedSource[]>();
    for (const entry of resolved) {
      const bucket = byClass.get(entry.source.privacyClass);
      if (bucket) bucket.push(entry);
      else byClass.set(entry.source.privacyClass, [entry]);
    }
    return [...byClass.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [resolved]);

  return (
    <details className="group rounded-lg border border-border">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 px-4 py-2.5 text-sm font-medium hover:bg-muted/40">
        <ChevronRight className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-90" />
        {t('sources_panel.all_sources', { count: String(resolved.length), platform: platformName(t, platform) })}
        <span className="ml-auto text-xs font-normal text-muted-foreground">{t('sources_panel.grouped_by')}</span>
      </summary>
      <div className="border-t border-border px-4 pb-3">
        {groups.map(([privacyClass, items]) => (
          <div className="pt-3" key={privacyClass}>
            <p className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
              {translateCatalog(t, 'privacy_class', privacyClass, privacyClassLabel(privacyClass))}
            </p>
            <ul className="mt-1.5 grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2 xl:grid-cols-3">
              {items.map((entry) => {
                const summary = settingSummary(t, entry);
                return (
                  <li
                    className="flex items-start justify-between gap-3 border-b border-border/50 py-1.5 text-sm last:border-0"
                    data-collection-source={entry.source.value}
                    key={entry.source.value}
                    title={translateCatalog(t, 'source_records', entry.source.value, entry.source.records)}
                  >
                    <div className="min-w-0">
                      <p className={cn(!entry.enabled && 'text-muted-foreground')}>
                        {translateCatalog(t, 'source', entry.source.value, entry.source.label)}
                      </p>
                      <p className="text-xs text-muted-foreground">{sourceBuilds(t, entry.source)}</p>
                      {summary && <p className="text-xs text-muted-foreground">{summary}</p>}
                      {entry.enabled && <SourceSamplingSummary source={entry.source} stored={entry.stored} />}
                    </div>
                    <span className={cn('shrink-0 text-xs', entry.enabled ? 'text-success' : 'text-muted-foreground')}>
                      {entry.enabled ? (entry.required ? t('common.required') : t('common.active')) : t('common.off')}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </details>
  );
}
