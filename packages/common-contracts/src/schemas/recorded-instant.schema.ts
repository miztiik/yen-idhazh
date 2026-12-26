/** Which UTC dates and instants can an observation name? */
import { z } from "zod";
import { RECORDED_INSTANT_PATTERN, validRecordedInstant } from "../observation-order";
// Not from `primitives`, which hashes with `node:crypto` and so cannot load in a browser.
import { DateStampSchema } from "./date-stamp.schema";

export const RecordedInstantSchema = z.string().regex(RECORDED_INSTANT_PATTERN)
  .refine(validRecordedInstant, "must be a valid UTC second or millisecond instant");
export const AccountingDaySchema = DateStampSchema.refine(
  (day) => validRecordedInstant(`${day}T00:00:00Z`),
  "must be a valid UTC accounting day",
);
