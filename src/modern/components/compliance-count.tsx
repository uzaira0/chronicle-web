import { ShieldAlert } from 'lucide-react';
import { useEffect, useId, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { useTranslator } from '@/i18n';
import { cn } from '@/lib/utils';
import { useGetComplianceCountsQuery } from '@/state/study-operations-api';

const SEEN_KEY_PREFIX = 'chronicle.compliance-seen.';
const POLLING = { pollingInterval: 300_000, skipPollingIfUnfocused: true } as const;

/**
 * Participants needing attention in each study (those with an alert nobody acknowledged), from the server's
 * GET /compliance/counts in batches, refreshed every five minutes while focused.
 */
export function useComplianceCounts(studyIds: readonly string[]): Record<string, number> | undefined {
  const ids = useMemo(() => [...new Set(studyIds)].sort(), [studyIds]);
  const { currentData } = useGetComplianceCountsQuery(ids, { skip: ids.length === 0, ...POLLING });
  return currentData;
}

/** One study's count; null until it is known or when the server keeps none (legacy storage layout). */
export function useComplianceCount(studyId: string): number | null {
  const ids = useMemo(() => (studyId ? [studyId] : []), [studyId]);
  return useComplianceCounts(ids)?.[studyId] ?? null;
}

function readSeen(studyId: string): number | null {
  try {
    const value = localStorage.getItem(SEEN_KEY_PREFIX + studyId);
    return value === null || !/^\d+$/.test(value) ? null : Number(value);
  } catch {
    return null;
  }
}

/** Records the count the researcher has seen, so the banner shows again only when it rises past it. */
export function markComplianceSeen(studyId: string, count: number) {
  try {
    localStorage.setItem(SEEN_KEY_PREFIX + studyId, String(count));
  } catch {
    /* Storage may be disabled; the banner then shows only for this page's own rises. */
  }
}

/** The count as a short phrase: "3 need attention", "All clear", or "Not available" before it is known. */
export function complianceCountText(t: ReturnType<typeof useTranslator>['t'], count: number | null): string {
  if (count === null) return t('compliance_count.unknown');
  if (count === 0) return t('compliance_count.none');
  return t('compliance_count.count', { count });
}

/** A study's compliance count, linked to its Compliance page. The study list passes the counts it read at once. */
export function ComplianceCountLink({
  studyId,
  count,
  className,
}: {
  studyId: string;
  count: number | null;
  className?: string | undefined;
}) {
  const { t } = useTranslator();
  return (
    <Link
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md text-sm underline-offset-4 hover:underline',
        (count ?? 0) > 0 ? 'font-medium text-warning' : 'text-muted-foreground',
        className,
      )}
      data-compliance-count={count ?? 'unknown'}
      to={`/studies/${encodeURIComponent(studyId)}/compliance`}
    >
      <ShieldAlert className="h-4 w-4 shrink-0" />
      {complianceCountText(t, count)}
    </Link>
  );
}

/** The study page's count: its own request for the one study. */
export function StudyComplianceCountLink({ studyId, className }: { studyId: string; className?: string }) {
  return <ComplianceCountLink className={className} count={useComplianceCount(studyId)} studyId={studyId} />;
}

/**
 * A banner on the study page when the count rose since the researcher last saw it (the Compliance page or Dismiss
 * marks it seen). The first count a browser sees becomes its baseline without a banner.
 */
export function ComplianceRiseBanner({
  studyId,
  onCompliancePage = false,
}: {
  studyId: string;
  onCompliancePage?: boolean;
}) {
  const { t } = useTranslator();
  const titleId = useId();
  const count = useComplianceCount(studyId);
  const [seen, setSeen] = useState<number | null>(() => readSeen(studyId));
  useEffect(() => {
    if (count === null) return;
    if (seen === null || onCompliancePage || count < seen) {
      markComplianceSeen(studyId, count);
      setSeen(count);
    }
  }, [count, seen, studyId, onCompliancePage]);
  if (count === null || seen === null || count <= seen || onCompliancePage) return null;
  const dismiss = () => {
    markComplianceSeen(studyId, count);
    setSeen(count);
  };
  return (
    <section
      aria-labelledby={titleId}
      className="flex flex-wrap items-center gap-3 rounded-lg border border-warning/50 bg-warning-bg px-4 py-3 text-sm text-warning"
      role="status"
    >
      <p className="flex min-w-0 flex-1 basis-60 items-center gap-2 font-medium" id={titleId}>
        <ShieldAlert className="h-4 w-4 shrink-0" />
        {t('compliance_count.banner', { count, previous: String(seen) })}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button asChild size="sm" variant="outline">
          <Link onClick={dismiss} to={`/studies/${encodeURIComponent(studyId)}/compliance`}>
            {t('compliance_count.open')}
          </Link>
        </Button>
        <Button onClick={dismiss} size="sm" variant="ghost">
          {t('compliance_count.dismiss')}
        </Button>
      </div>
    </section>
  );
}
