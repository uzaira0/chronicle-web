import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

type StatCardProps = {
  /** `natural` keeps the label's own case: the eyebrow's CSS uppercase prints iOS as IOS. */
  casing?: 'eyebrow' | 'natural';
  className?: string;
  label: ReactNode;
  tone?: 'default' | 'muted';
  value: ReactNode;
};

export function StatCard({ casing = 'eyebrow', className, label, tone = 'muted', value }: StatCardProps) {
  return (
    <div
      className={cn(
        'rounded-lg border p-4',
        tone === 'default' ? 'border-info bg-info-bg text-info' : 'border-border bg-muted/50',
        className,
      )}
    >
      <p
        className={cn(
          'font-semibold text-muted-foreground',
          casing === 'eyebrow' ? 'text-2xs uppercase tracking-eyebrow' : 'text-xs',
        )}
      >
        {label}
      </p>
      <p className="mt-2 text-2xl font-semibold tabular-nums text-foreground">{value}</p>
    </div>
  );
}
