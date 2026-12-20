/** Locate a publication window and its compact periods on the UTC calendar. */
import type { z } from "zod";
import type { PeriodSchema } from "./schemas/envelope.schema";

const DAY_MS = 86_400_000;

export function shiftPublicationDay(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

export function publicationDayWindow(day: string, days: number, anchor: "right" | "centre") {
  const end = anchor === "right" ? day : shiftPublicationDay(day, Math.floor((days - 1) / 2));
  return { start: shiftPublicationDay(end, -(days - 1)), end };
}

export function publicationPeriodDays(period: z.infer<typeof PeriodSchema>, covers: string) {
  if (period === "daily") return { start: covers, end: covers };
  if (period === "yearly") return { start: `${covers}-01-01`, end: `${covers}-12-31` };
  const first = new Date(`${covers}-01T00:00:00Z`);
  const last = new Date(first);
  last.setUTCMonth(first.getUTCMonth() + 1, 0);
  return { start: `${covers}-01`, end: last.toISOString().slice(0, 10) };
}
