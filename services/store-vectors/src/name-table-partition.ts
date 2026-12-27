/** Which ISO week, table name and snapshot file does each part of a table have? */
const DAY_MS = 86_400_000;

/** ISO 8601 week of a UTC instant: a week belongs to the year of its Thursday, so week 01 holds 4 January. */
export function isoWeekOf(instant: Date): string {
  const weekday = (instant.getUTCDay() + 6) % 7;
  const thursday = new Date(Date.UTC(instant.getUTCFullYear(), instant.getUTCMonth(), instant.getUTCDate() - weekday + 3));
  const year = thursday.getUTCFullYear();
  const week = 1 + Math.floor((thursday.getTime() - Date.UTC(year, 0, 1)) / (7 * DAY_MS));
  return `${year}-W${String(week).padStart(2, "0")}`;
}

/** The week of `now` and the weeks before it, oldest first. The names sort in time order. */
export function keptWeeks(now: Date, count: number): string[] {
  return Array.from({ length: count }, (_, age) => isoWeekOf(new Date(now.getTime() - (count - 1 - age) * 7 * DAY_MS)));
}

/** The weeks that left the window most recently, whose files an earlier snapshot may still hold. */
export function lapsedWeeks(now: Date, count: number): string[] {
  return keptWeeks(new Date(now.getTime() - count * 7 * DAY_MS), count);
}

export function physicalTableName(table: string, partition: string): string {
  return partition === "" ? table : `${table}-${partition}`;
}

export function tableFileName(file: string, partition: string): string {
  return `${physicalTableName(file, partition)}.tar`;
}
