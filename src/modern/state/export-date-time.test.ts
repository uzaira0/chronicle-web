import { describe, expect, test } from 'bun:test';
import { simulateUnsupportedTimeZone } from '@/test/browser-env';
import { isCalendarDay, toExportDateTime } from './study-operations-api';

describe('study calendar boundaries', () => {
  test.each([
    ['UTC', '2026-09-06', '2026-09-06T00:00:00.000Z', '2026-09-07T00:00:00.000Z'],
    ['America/Santiago', '2026-09-05', '2026-09-05T00:00:00.000-04:00', '2026-09-06T00:00:00.000-04:00'],
    ['America/Santiago', '2026-09-06', '2026-09-06T01:00:00.000-03:00', '2026-09-07T00:00:00.000-03:00'],
    ['Asia/Kolkata', '2026-09-06', '2026-09-06T00:00:00.000+05:30', '2026-09-07T00:00:00.000+05:30'],
  ])('resolves %s without consulting the browser zone', (zone, day, start, end) => {
    expect(toExportDateTime(day, false, zone)).toBe(start);
    expect(toExportDateTime(day, true, zone)).toBe(end);
  });

  test('treats a URL day that is not on the calendar as invalid instead of throwing', () => {
    for (const day of ['2026-99-99', '2026-02-30', '2026-13-01']) {
      expect(isCalendarDay(day)).toBe(false);
      expect(() => toExportDateTime(day, false, 'UTC')).not.toThrow();
    }
    expect(isCalendarDay('2028-02-29')).toBe(true);
  });

  test('keeps an existing instant unchanged', () => {
    expect(toExportDateTime('2026-09-01T00:00:00Z', false, 'America/Chicago')).toBe('2026-09-01T00:00:00Z');
  });
});

test('skipped-midnight exclusive bounds preserve both instant and diagnostic calendar day', () => {
  const end = toExportDateTime('2026-09-05', true, 'America/Santiago');
  expect(new Date(end).toISOString()).toBe('2026-09-06T04:00:00.000Z');
  expect(end.slice(0, 19)).toBe('2026-09-06T00:00:00');
});

test('an older browser without the Coyhaique zone exports both endpoints at the Aysén offset', () => {
  const restoreTimeZone = simulateUnsupportedTimeZone('America/Coyhaique');
  try {
    expect(toExportDateTime('2027-07-01', false, 'America/Coyhaique')).toBe('2027-07-01T00:00:00.000-03:00');
    expect(toExportDateTime('2027-07-01', true, 'America/Coyhaique')).toBe('2027-07-02T00:00:00.000-03:00');
    expect(toExportDateTime('2024-07-01', false, 'America/Coyhaique')).toBe('2024-07-01T00:00:00.000-04:00');
  } finally {
    restoreTimeZone();
  }
});

test.each([
  ['America/Santiago', '2027-04-03', '2027-04-03T03:00:00.000Z', '2027-04-04T04:00:00.000Z'],
  ['America/Santiago', '2027-09-05', '2027-09-05T04:00:00.000Z', '2027-09-06T03:00:00.000Z'],
  ['Pacific/Easter', '2027-04-03', '2027-04-03T05:00:00.000Z', '2027-04-04T06:00:00.000Z'],
  ['Pacific/Easter', '2027-09-04', '2027-09-04T06:00:00.000Z', '2027-09-05T05:00:00.000Z'],
  ['America/Punta_Arenas', '2027-07-01', '2027-07-01T03:00:00.000Z', '2027-07-02T03:00:00.000Z'],
  ['America/Coyhaique', '2027-07-01', '2027-07-01T03:00:00.000Z', '2027-07-02T03:00:00.000Z'],
])('the %s export contains exactly the instants for %s', (zone, day, start, end) => {
  expect(new Date(toExportDateTime(day, false, zone)).toISOString()).toBe(start);
  expect(new Date(toExportDateTime(day, true, zone)).toISOString()).toBe(end);
});
