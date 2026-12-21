import { describe, expect, test } from 'bun:test';

import type { AppUsageDayApp } from '@/state/study-operations-api';
import { simulateUnsupportedTimeZone } from '@/test/browser-env';
import {
  allRangesChosen,
  buildHourlySubmission,
  getTimeRange,
  groupByHourly,
  HOURLY_OTHER_USER,
  HOURLY_SURVEY_USER,
  hourlyNextStep,
  hourlyPrevStep,
  isHourlyFinalStep,
  mergeSelections,
  remainingRanges,
  sortedBucketRanges,
} from './hourly-survey-core';

/** One app with a one-hour block starting at each of [starts] (UTC). */
const app = (pkg: string, label: string, ...starts: string[]): AppUsageDayApp => ({
  appLabel: label,
  appPackageName: pkg,
  blocks: starts.map((start) => ({ end: new Date(Date.parse(start) + 3_600_000).toISOString(), start })),
});

function must<T>(value: T | undefined): T {
  if (value === undefined) {
    throw new Error('expected a defined value');
  }
  return value;
}

describe('getTimeRange — hour-aligned, tz-aware bucket labels', () => {
  test('UTC mid-hour buckets to the hour window', () => {
    expect(getTimeRange('2024-01-15T09:30:00.000Z', 'UTC')).toBe('9am - 10am');
    expect(getTimeRange('2024-01-15T00:05:00.000Z', 'UTC')).toBe('12am - 1am');
    expect(getTimeRange('2024-01-15T23:15:00.000Z', 'UTC')).toBe('11pm - 12am');
  });

  test('the bucket is computed in the record timezone', () => {
    // 09:30 UTC is 04:30 in New York (EST, -05:00)
    expect(getTimeRange('2024-01-15T09:30:00.000Z', 'America/New_York')).toBe('4am - 5am');
  });

  test('a bad/missing timezone falls back to UTC rather than throwing', () => {
    expect(getTimeRange('2024-01-15T09:30:00.000Z', 'Not/AZone')).toBe('9am - 10am');
    expect(getTimeRange('2024-01-15T09:30:00.000Z', '')).toBe('9am - 10am');
  });
});

describe('groupByHourly + sortedBucketRanges', () => {
  test('groups by package, keeps the label, buckets by study-zone hour, and sorts chronologically', () => {
    const grouped = groupByHourly(
      [
        app('com.a', 'A', '2024-01-15T10:00:00.000Z', '2024-01-15T09:00:00.000Z'),
        app('com.b', 'B', '2024-01-15T21:00:00.000Z'),
      ],
      'UTC',
    );
    expect(Object.keys(grouped).sort()).toEqual(['com.a', 'com.b']);
    expect(grouped['com.a']?.appLabel).toBe('A');
    // chronological, not lexical ("10am" must not sort before "9am")
    expect(sortedBucketRanges(must(grouped['com.a']))).toEqual(['9am - 10am', '10am - 11am']);
    expect(sortedBucketRanges(must(grouped['com.b']))).toEqual(['9pm - 10pm']);
  });

  test('asks only unanswered blocks, and leaves out an app whose blocks are all answered', () => {
    const answered = app('com.a', 'A', '2024-01-15T09:00:00.000Z', '2024-01-15T10:00:00.000Z');
    const [first, second] = answered.blocks;
    const grouped = groupByHourly(
      [
        { ...answered, blocks: [{ ...must(first), users: [] }, must(second)] },
        {
          ...app('com.b', 'B', '2024-01-15T09:00:00.000Z'),
          blocks: [{ ...must(app('', '', '2024-01-15T09:00:00.000Z').blocks[0]), users: ['Study Participant'] }],
        },
      ],
      'UTC',
    );
    expect(Object.keys(grouped)).toEqual(['com.a']);
    expect(sortedBucketRanges(must(grouped['com.a']))).toEqual(['10am - 11am']);
  });

  // America/Santiago leaves DST at 24:00 on 2026-04-04: 23:00-24:00 happens twice, and both hours are asked.
  test('a repeated hour on the DST day gets two distinguishable buckets', () => {
    const grouped = groupByHourly(
      [app('com.a', 'A', '2026-04-05T02:00:00.000Z', '2026-04-05T03:00:00.000Z')],
      'America/Santiago',
    );
    const ranges = sortedBucketRanges(must(grouped['com.a']));
    expect(ranges).toHaveLength(2);
    expect(new Set(ranges).size).toBe(2);
  });

  test('an older browser without the Coyhaique zone preserves both local labels in its historical repeated hour', () => {
    const restoreTimeZone = simulateUnsupportedTimeZone('America/Coyhaique');
    try {
      const earlier = '2024-04-07T02:00:00.000Z';
      const later = '2024-04-07T03:00:00.000Z';
      const grouped = groupByHourly([app('com.a', 'A', earlier, later)], 'America/Coyhaique');
      expect(grouped['com.a']?.buckets).toEqual({
        '11pm - 12am': earlier,
        '11pm - 12am (GMT-4)': later,
      });
    } finally {
      restoreTimeZone();
    }
  });

  // A zone this browser's Intl does not know falls back to UTC hours; two blocks in one UTC hour are still both asked.
  test('an unknown zone still asks every block when two share an hour label', () => {
    const grouped = groupByHourly(
      [app('com.a', 'A', '2026-04-05T02:00:00.000Z', '2026-04-05T02:30:00.000Z')],
      'Not/AZone',
    );
    expect(Object.values(must(grouped['com.a']).buckets).sort()).toEqual([
      '2026-04-05T02:00:00.000Z',
      '2026-04-05T02:30:00.000Z',
    ]);
  });
});

describe('wizard step machine (upstream HourlyAppUsageSurvey getNextStep)', () => {
  const open = { allChildOnly: false, hasSharedApps: true, allSharedHoursChosen: false };

  test('forward flow with shared apps walks every step then submits', () => {
    expect(hourlyNextStep('intro', open)).toBe('selectChildApps');
    expect(hourlyNextStep('selectChildApps', open)).toBe('selectSharedApps');
    expect(hourlyNextStep('selectSharedApps', open)).toBe('resolveSharedApps');
    expect(hourlyNextStep('resolveSharedApps', open)).toBe('resolveOtherApps');
    expect(hourlyNextStep('resolveOtherApps', open)).toBeNull();
  });

  test('no shared apps short-circuits to submit after the shared-apps step', () => {
    const none = { ...open, hasSharedApps: false };
    expect(hourlyNextStep('selectSharedApps', none)).toBeNull();
    expect(isHourlyFinalStep('selectSharedApps', none)).toBe(true);
    expect(isHourlyFinalStep('selectSharedApps', open)).toBe(false);
    expect(isHourlyFinalStep('intro', none)).toBe(false);
    expect(isHourlyFinalStep('resolveOtherApps', open)).toBe(true);
  });

  // Upstream: selecting every app as the participant's alone enables Submit on the first step.
  test('every app marked as the participant alone submits from the first step', () => {
    const all = { ...open, allChildOnly: true };
    expect(hourlyNextStep('selectChildApps', all)).toBeNull();
    expect(isHourlyFinalStep('selectChildApps', all)).toBe(true);
    expect(isHourlyFinalStep('selectChildApps', open)).toBe(false);
  });

  // Upstream: once every hour of every shared app is chosen in the first pass, nothing remains and Submit shows.
  test('every shared hour chosen in the first pass submits without the remaining-hours step', () => {
    const chosen = { ...open, allSharedHoursChosen: true };
    expect(hourlyNextStep('resolveSharedApps', chosen)).toBeNull();
    expect(isHourlyFinalStep('resolveSharedApps', chosen)).toBe(true);
    expect(isHourlyFinalStep('resolveSharedApps', open)).toBe(false);
  });

  test('prev walks back and stops at intro', () => {
    expect(hourlyPrevStep('resolveOtherApps')).toBe('resolveSharedApps');
    expect(hourlyPrevStep('selectChildApps')).toBe('intro');
    expect(hourlyPrevStep('intro')).toBeNull();
  });
});

describe('mergeSelections + remainingRanges (primary + remaining passes)', () => {
  test('remainingRanges excludes buckets already chosen in the primary pass', () => {
    const grouped = groupByHourly(
      [app('com.a', 'A', '2024-01-15T09:00:00.000Z', '2024-01-15T10:00:00.000Z', '2024-01-15T11:00:00.000Z')],
      'UTC',
    );
    expect(remainingRanges(must(grouped['com.a']), new Set(['9am - 10am']))).toEqual(['10am - 11am', '11am - 12pm']);
  });

  test('mergeSelections unions per app', () => {
    const merged = mergeSelections(
      { 'com.a': new Set(['9am - 10am']) },
      { 'com.a': new Set(['10am - 11am']), 'com.b': new Set(['1pm - 2pm']) },
    );
    expect([...must(merged['com.a'])].sort()).toEqual(['10am - 11am', '9am - 10am']);
    expect([...must(merged['com.b'])]).toEqual(['1pm - 2pm']);
  });
});

describe('buildHourlySubmission — every asked block gets an answer', () => {
  // The stored `users` values are the canonical English strings, whatever the page language.
  test('the stored answers are the canonical strings', () => {
    expect(HOURLY_SURVEY_USER).toBe('Study Participant');
    expect(HOURLY_OTHER_USER).toBe('Someone Else');
  });

  test('participant-only apps and chosen shared hours are the participant; every other asked hour is someone else', () => {
    const grouped = groupByHourly(
      [
        app('com.child', 'Child', '2024-01-15T09:00:00.000Z', '2024-01-15T14:00:00.000Z'),
        app('com.shared', 'Shared', '2024-01-15T09:00:00.000Z', '2024-01-15T10:00:00.000Z'),
        app('com.untouched', 'Untouched', '2024-01-15T11:00:00.000Z'),
      ],
      'UTC',
    );

    const submission = buildHourlySubmission(grouped, new Set(['com.child']), {
      'com.shared': new Set(['9am - 10am']),
    });

    const rows = submission.map((row) => `${row.appPackageName}@${row.blockStart}=${row.users.join('|')}`).sort();
    expect(rows).toEqual([
      'com.child@2024-01-15T09:00:00.000Z=Study Participant',
      'com.child@2024-01-15T14:00:00.000Z=Study Participant',
      'com.shared@2024-01-15T09:00:00.000Z=Study Participant',
      'com.shared@2024-01-15T10:00:00.000Z=Someone Else',
      'com.untouched@2024-01-15T11:00:00.000Z=Someone Else',
    ]);
  });

  test('an app that is both participant-only and in shared selections is answered once per hour', () => {
    const grouped = groupByHourly(
      [app('com.dup', 'Dup', '2024-01-15T09:00:00.000Z', '2024-01-15T10:00:00.000Z')],
      'UTC',
    );
    const submission = buildHourlySubmission(grouped, new Set(['com.dup']), { 'com.dup': new Set(['9am - 10am']) });
    expect(submission).toHaveLength(2);
  });
});

describe('allRangesChosen', () => {
  test('is true only when every hour of every shared app is chosen', () => {
    const grouped = groupByHourly(
      [
        app('com.a', 'A', '2024-01-15T09:00:00.000Z', '2024-01-15T10:00:00.000Z'),
        app('com.b', 'B', '2024-01-15T11:00:00.000Z'),
      ],
      'UTC',
    );
    const shared = new Set(['com.a', 'com.b']);
    expect(
      allRangesChosen(grouped, shared, { 'com.a': new Set(['9am - 10am']), 'com.b': new Set(['11am - 12pm']) }),
    ).toBe(false);
    expect(
      allRangesChosen(grouped, shared, {
        'com.a': new Set(['9am - 10am', '10am - 11am']),
        'com.b': new Set(['11am - 12pm']),
      }),
    ).toBe(true);
    expect(allRangesChosen(grouped, new Set(), {})).toBe(false);
  });
});
