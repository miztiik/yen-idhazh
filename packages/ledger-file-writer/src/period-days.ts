/** Which UTC days does one compact period cover, from its first to its last? */

const DAY_MS = 86_400_000;

/** `covers` is the day itself for a daily period, `YYYY-MM` for a monthly one and `YYYY` for a yearly one. */
export function daysOfPeriod(period: "daily" | "monthly" | "yearly", covers: string): string[] {
  if (period === "daily") return [covers];
  const start = period === "yearly" ? `${covers}-01-01` : `${covers}-01`;
  const from = new Date(`${start}T00:00:00.000Z`);
  const end = period === "yearly"
    ? new Date(Date.UTC(from.getUTCFullYear() + 1, 0, 1))
    : new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1));
  const days: string[] = [];
  for (let cursor = from; cursor < end; cursor = new Date(cursor.getTime() + DAY_MS)) {
    days.push(cursor.toISOString().slice(0, 10));
  }
  return days;
}
