import { addDays } from '../cycle-schedule/calendar';
import type { SeriesInput } from './schema';

export function localClock(now: Date, timezone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map(part => [part.type, part.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

const dateOf = (day: string) => new Date(day + 'T00:00:00Z');
const weekdayOf = (day: string) => dateOf(day).getUTCDay();

export function matchesCadence(day: string, anchor: string, cadence: SeriesInput['cadence']) {
  if (day < anchor) return false;
  const date = dateOf(day);
  switch (cadence.kind) {
    case 'daily': return true;
    case 'weekdays': return date.getUTCDay() >= 1 && date.getUTCDay() <= 5;
    case 'weekly': {
      if (date.getUTCDay() !== cadence.weekday) return false;
      const first = addDays(anchor, (cadence.weekday - weekdayOf(anchor) + 7) % 7);
      const weeks = (date.getTime() - dateOf(first).getTime()) / (7 * 86_400_000);
      return weeks >= 0 && weeks % cadence.interval === 0;
    }
    case 'monthly_date': return date.getUTCDate() === cadence.day;
    case 'monthly_weekday':
      return date.getUTCDay() === cadence.weekday && (cadence.ordinal === -1
        ? dateOf(addDays(day, 7)).getUTCMonth() !== date.getUTCMonth()
        : Math.ceil(date.getUTCDate() / 7) === cadence.ordinal);
  }
}
