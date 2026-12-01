import type { UpdateSchedule } from "./schema";

const dayMs = 86_400_000;
const dateOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const midnight = (date: string) => Date.parse(date + "T00:00:00Z");
const interval = (cadence: UpdateSchedule["cadence"]) => cadence === "weekly" ? 7 : 14;
type LocalClock = { date: string; time: string };

export function firstDue(schedule: UpdateSchedule, local: LocalClock, reminderTime: string) {
  const day = midnight(local.date);
  let offset = (schedule.weekday - new Date(day).getUTCDay() + 7) % 7;
  if (offset === 0 && local.time >= reminderTime) offset = 7;
  return dateOf(day + offset * dayMs);
}

/** Work in local calendar dates so a DST transition never shifts the weekday. */
export function updatePeriods(
  schedule: { cadence: UpdateSchedule["cadence"]; starts_on: string },
  local: LocalClock,
  reminderTime: string,
) {
  const first = midnight(schedule.starts_on);
  const current = midnight(local.date) - (local.time < reminderTime ? dayMs : 0);
  const span = interval(schedule.cadence) * dayMs;
  const elapsed = Math.floor((current - first) / span);
  return {
    due: elapsed < 0 ? null : dateOf(first + elapsed * span),
    next: dateOf(first + Math.max(0, elapsed + 1) * span),
  };
}
