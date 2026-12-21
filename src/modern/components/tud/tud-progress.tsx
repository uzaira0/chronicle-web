// The diary-day progress bar upstream showed above each activity page (chronicle-web ProgressBar, 5ae56471; dropped in
// the April 2026 rewrite): how far the activities entered so far reach between the day's start and end times.
import { timeToMinutes } from './tud-flow';

const DAY_MINUTES = 24 * 60;

/**
 * The share of the diary day covered, from 0 to 1, or null while a time is missing. A day that ends after midnight
 * (end before start on the clock) and an activity time after midnight count from the start into the next day.
 */
export function diaryProgress(dayStart: unknown, dayEnd: unknown, current: unknown): number | null {
  const start = timeToMinutes(dayStart);
  const endClock = timeToMinutes(dayEnd);
  const currentClock = timeToMinutes(current);
  if (start === null || endClock === null || currentClock === null) return null;
  const end = endClock <= start ? endClock + DAY_MINUTES : endClock;
  const reached = currentClock < start ? currentClock + DAY_MINUTES : currentClock;
  return Math.min(1, Math.max(0, (reached - start) / (end - start)));
}

export function DiaryProgressBar({
  label,
  progress,
  startLabel,
  currentLabel,
  endLabel,
}: {
  label: string;
  progress: number;
  startLabel: string;
  currentLabel: string;
  endLabel: string;
}) {
  const percent = Math.round(progress * 100);
  return (
    <div className="space-y-1.5" data-diary-progress={percent}>
      <div
        aria-label={label}
        aria-valuemax={100}
        aria-valuemin={0}
        aria-valuenow={percent}
        aria-valuetext={currentLabel || startLabel}
        className="h-2.5 w-full overflow-hidden rounded-full bg-muted"
        role="progressbar"
      >
        {/* The filled part is an SVG rect sized by attribute, so no inline style sets the width. */}
        <svg aria-hidden="true" className="block h-full w-full" preserveAspectRatio="none" viewBox="0 0 100 1">
          <rect className="fill-primary" height="1" rx="0" width={percent} x="0" y="0" />
        </svg>
      </div>
      <div className="flex justify-between gap-2 text-xs text-muted-foreground" dir="ltr">
        <span>{startLabel}</span>
        <span>{progress > 0 && progress < 1 ? currentLabel : ''}</span>
        <span>{endLabel}</span>
      </div>
    </div>
  );
}
