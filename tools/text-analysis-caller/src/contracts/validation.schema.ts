/** Which shared date and UTF-8 text values may text-analysis contracts accept? */
import { z } from "zod";
import { isNonblankUtf8 } from "../codepoints";

export function isUtcDateStamp(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export const UtcDateStampSchema = z.string().refine(
  isUtcDateStamp,
  "Settings versions must be YYYY-MM-DD UTC dates",
);

export const NonblankUtf8Schema = z.string().refine(
  isNonblankUtf8,
  "Text must be nonblank valid UTF-8",
);
