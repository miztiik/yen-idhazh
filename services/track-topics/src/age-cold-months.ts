/** Which UTC month is a cold record filed under, and is a snapshot's cold file older than the months kept? */
import { readSnapshotFile } from "../../persist-state/src/name-state-assets";

/** `YYYY-MM`, the UTC month of an instant. */
export const monthOf = (instant: string | number | Date) => new Date(instant).toISOString().slice(0, 7);

export function monthsBefore(month: string, count: number): string {
  const [year, number] = month.split("-").map(Number);
  const at = year! * 12 + number! - 1 - count;
  return `${Math.floor(at / 12)}-${String(at % 12 + 1).padStart(2, "0")}`;
}

export function isExpiredColdFile(file: string, oldestKeptMonth: string): boolean {
  const parsed = readSnapshotFile(file);
  return parsed?.kind === "cold" && parsed.period! < oldestKeptMonth;
}
