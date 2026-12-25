/** What do the events of one collection walk say about its window, its order and its page counts? */
import { z } from "zod";
import { DateStampSchema } from "./primitives";
import { GARDENER_EVENT_CONTRACT, GardenerSeveritySchema } from "./gardener-event-vocabulary.schema";

// The window one pass holds members to, its ceiling and its mark, said before it lists any.
export const WindowChosenDataSchema = z.strictObject({
  severity: GardenerSeveritySchema,
  collection: z.string().min(1).describe("What the pass takes members of."),
  since: DateStampSchema.nullable().describe("The oldest UTC day a member may be from."),
  until: DateStampSchema.nullable().describe("The newest UTC day a member may be from."),
  ceiling: z.int().min(0).nullable().describe("The most members the pass takes. Null is no ceiling; 0 is a survey."),
  dry_run: z.boolean(),
  mark: DateStampSchema.nullable().describe("The UTC day an earlier pass handled every member through, or null on a pass that walks no mark."),
}).meta(GARDENER_EVENT_CONTRACT);

// A walk from a mark met a member from an earlier day than one before it, so the mark stays.
export const MemberOutOfOrderDataSchema = z.strictObject({
  severity: GardenerSeveritySchema,
  collection: z.string().min(1),
  day: DateStampSchema.describe("The UTC day of the member that came late."),
  after: DateStampSchema.describe("The newest UTC day of a member before it."),
}).meta(GARDENER_EVENT_CONTRACT);

// A page holds a member from a day before one on a page read earlier, so every page is read.
export const PageOutOfOrderDataSchema = z.strictObject({
  severity: GardenerSeveritySchema,
  collection: z.string().min(1),
  page: z.int().min(1).describe("The page, as the collection numbers them."),
}).meta(GARDENER_EVENT_CONTRACT);

// The counts below came from outside the pass, so they take the value as given and logging can never stop a pass.
export const PageCountChangedDataSchema = z.strictObject({
  severity: GardenerSeveritySchema,
  collection: z.string().min(1),
  page: z.int().min(1),
  counted: z.int().describe("What that page says the collection holds."),
  expected: z.int().describe("The first page's count less what this walk deleted."),
}).meta(GARDENER_EVENT_CONTRACT);

export const ListEndMissingDataSchema = z.strictObject({
  severity: GardenerSeveritySchema,
  collection: z.string().min(1),
  page: z.int().min(1).describe("The page the count says is the last."),
  first_count: z.int().describe("What the first page says the collection holds."),
}).meta(GARDENER_EVENT_CONTRACT);
