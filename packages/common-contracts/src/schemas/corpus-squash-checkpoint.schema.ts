/** Which UTC day did the Gardener last complete corpus history cleanup? */
import { z } from "zod";
import { DateStampSchema, SchemaVersionSchema } from "./primitives";

// The Pydantic `CorpusSquashCheckpoint` is the authority for this persisted shape, and
// `test_gardener_typescript_bindings.py` holds this copy to it.
export const CORPUS_SQUASH_CHECKPOINT_VERSION = "2026-12-06" as const;

function isCalendarDay(day: string): boolean {
  const instant = Date.parse(`${day}T00:00:00Z`);
  return !day.startsWith("0000") && Number.isFinite(instant) && new Date(instant).toISOString().slice(0, 10) === day;
}

export const CorpusSquashCheckpointSchema = z.strictObject({
  version: SchemaVersionSchema.default(CORPUS_SQUASH_CHECKPOINT_VERSION),
  // The calendar check runs only on a well-formed stamp, so a malformed one is refused once, by its spelling.
  last_run: DateStampSchema.pipe(z.string().refine(isCalendarDay, "last_run must be a real calendar day")).nullable().default(null)
    .describe("UTC day the Gardener last completed corpus history cleanup."),
}).meta({
  version: CORPUS_SQUASH_CHECKPOINT_VERSION,
  readCompatibility: "Initial shape; missing last_run defaults to null.",
  changelog: [
    {
      version: "2026-12-06",
      change: "Separate the history-cleanup stamp from the article snapshot.",
      why: "Only Gardener writes the history cadence.",
    },
  ],
});
export type CorpusSquashCheckpoint = z.infer<typeof CorpusSquashCheckpointSchema>;
