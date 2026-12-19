/** What makes a month search index describe its published stories and vectors? */
import { z } from "zod";
import {
  CountSchema, DateStampSchema, DigestItemIdSchema, MonthStampSchema, PositiveCountSchema,
  PositiveSchema, SchemaVersionSchema, SlugSchema, reject,
} from "./primitives";

export const SEARCH_INDEX_VERSION = "2026-12-08";

export const SearchIndexEntrySchema = z.preprocess(value => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  if (record.vertical !== null) return value;
  const { vertical: _vertical, ...rest } = record;
  return rest;
}, z.strictObject({
  date: DateStampSchema,
  item_id: DigestItemIdSchema,
  title: z.string().refine(value => {
    const length = Array.from(value).length;
    return length >= 1 && length <= 500;
  }),
  vertical: SlugSchema.optional(),
  vector: CountSchema.nullable().default(null),
}).superRefine((entry, ctx) => {
  if (entry.vertical !== undefined && !entry.item_id.startsWith(`${entry.vertical}-`)) {
    reject(ctx, "item_id must be addressed by its vertical", ["item_id"]);
  }
}));

export const SearchIndexSchema = z.strictObject({
  version: SchemaVersionSchema.default(SEARCH_INDEX_VERSION),
  month: MonthStampSchema,
  model_id: SlugSchema,
  dimensions: PositiveCountSchema,
  dtype: z.literal("int8"),
  scale: PositiveSchema,
  entries: z.array(SearchIndexEntrySchema),
}).superRefine((index, ctx) => {
  const addresses = new Set<string>();
  let previousDate = "";
  let offset = 0;
  for (const [position, entry] of index.entries.entries()) {
    if (!entry.date.startsWith(`${index.month}-`)) {
      reject(ctx, "entry date must be in the index month", ["entries", position, "date"]);
    }
    if (entry.date < previousDate) {
      reject(ctx, "entry dates must be in published order", ["entries", position, "date"]);
    }
    previousDate = entry.date;
    const address = `${entry.date}/${entry.item_id}`;
    if (addresses.has(address)) {
      reject(ctx, "an item appears at most once on a date", ["entries", position, "item_id"]);
    }
    addresses.add(address);
    if (entry.vector !== null) {
      if (entry.vector !== offset) {
        reject(ctx, `vector offset must be ${offset}`, ["entries", position, "vector"]);
      }
      offset += index.dimensions;
    }
  }
}).meta({
  version: SEARCH_INDEX_VERSION,
  changelog: [
    { version: "2026-12-08", change: "Allow current search entries without the historical feed cohort.", why: "An index names a story and its address without copying its current labels." },
    { version: "2026-09-12T18:40", change: "item_id accepts a second shape: sixteen Crockford base32 symbols.", why: "Ten decimal digits is 33 bits of an address, which collides on a busy day." },
    { version: "2026-09-10T09:00", change: "model_id keeps its type and its writer and gains a sentence on its meaning.", why: "The browser may now fetch the encoder from a second origin." },
    { version: "2026-08-26", change: "Initial shape: one month of published items in published order.", why: "The archive page inlined every committed day so on-device search could see it." },
  ],
  readCompatibility: "Historical cohorts retain their item prefix; current entries omit the cohort.",
});

export type SearchIndexEntry = z.infer<typeof SearchIndexEntrySchema>;
export type SearchIndex = z.infer<typeof SearchIndexSchema>;
