import { shiftCalendarDay, studyFormatter } from '@/lib/format';
import { FIELD, type PageAnswers, timeToMinutes } from './tud-flow';

export function diaryClockDate(date: string, field: string, answers: PageAnswers): string | null {
  switch (field) {
    case FIELD.ACTIVITY_START_TIME:
    case FIELD.ACTIVITY_END_TIME:
    case FIELD.DAY_START_TIME:
    case FIELD.DAY_END_TIME:
      return date;
    case 'bedTimeBeforeActivityDay': {
      const bed = timeToMinutes(answers[field]);
      const wake = timeToMinutes(answers[FIELD.DAY_START_TIME]);
      return bed !== null && wake !== null && bed < wake ? date : shiftCalendarDay(date, -1);
    }
    case 'wakeUpTimeAfterActivityDay':
      return shiftCalendarDay(date, 1);
    default:
      return null;
  }
}

// Time inputs supply a civil minute. An occurrence in a repeated hour also carries its selected UTC offset.
export function activityOffsets(date: string, time: string, timeZone: string): string[] {
  const wall = Date.parse(`${date}T${time.slice(0, 5)}:00Z`);
  if (!Number.isFinite(wall)) return [];
  const formatter = studyFormatter('en', { timeZone, timeZoneName: 'longOffset' }, wall);
  const offsetAt = (instant: number) =>
    formatter
      .formatToParts(instant)
      .find((part) => part.type === 'timeZoneName')
      ?.value.slice(3) || '+00:00';
  const day = 86_400_000;
  // Offsets on either side of the civil day cover both occurrences even for half-hour transitions.
  const offsets = new Set([offsetAt(wall - day), offsetAt(wall), offsetAt(wall + day)]);
  return [...offsets].filter((offset) => offsetAt(Date.parse(`${date}T${time.slice(0, 5)}:00${offset}`)) === offset);
}

export function activityInstant(date: string, value: unknown, timeZone: string): string | null {
  if (typeof value !== 'string') return null;
  const offsets = activityOffsets(date, value, timeZone);
  const offset = offsets.length === 1 ? offsets[0] : value.slice(5);
  return offset && offsets.includes(offset) ? `${date}T${value.slice(0, 5)}:00${offset}` : null;
}
