/** Name only the UTC dates reached by a configured similarity window. */
import { UtcDay } from "./declare-similarity-preparation";

export function utcDaysBefore(date: string, days: number): string[] {
  const day = new Date(`${date}T00:00:00Z`);
  return Array.from({ length: days }, () => {
    day.setUTCDate(day.getUTCDate() - 1);
    return UtcDay.parse(day.toISOString().slice(0, 10));
  });
}
