/** What did one candidate score at the committed lens weight and at the counterfactual weight? */
import { z } from "zod";
import { DateStampSchema, RunIdSchema, SchemaVersionSchema, reject } from "./primitives";

// backend/idhazh/contracts/counterfactual_score.py owns this row; this is its
// hand copy, held in step by test_native_typescript_bindings.py.
export const COUNTERFACTUAL_SCORE_ROW_VERSION = "2026-09-14T11:00" as const;
// Two six-place roundings of a score and one of the lens term can disagree by this much and still be rounding.
const SCORE_TOLERANCE = 2e-6;

export const CounterfactualScoreRowSchema = z.strictObject({
  version: SchemaVersionSchema.default(COUNTERFACTUAL_SCORE_ROW_VERSION),
  date: DateStampSchema,
  run_id: RunIdSchema,
  vertical: z.string().min(1),
  url_key: z.string().min(1),
  taken: z.boolean(),
  lens_id: z.string().default(""),
  lens_bonus: z.number().min(0),
  lens_multiplier: z.number().positive(),
  score_committed: z.number(),
  score_counterfactual: z.number(),
}).superRefine((row, ctx) => {
  if (row.lens_bonus !== 0 && row.lens_id === "") {
    reject(ctx, "a lens bonus with no lens named cannot be attributed to anything");
  }
  if (row.lens_id !== "" && row.lens_bonus === 0) {
    reject(ctx, "a lens worth nothing is not a lens this row can have matched");
  }
  const expected = row.lens_bonus * row.lens_multiplier - row.lens_bonus;
  if (Math.abs(row.score_counterfactual - row.score_committed - expected) > SCORE_TOLERANCE) {
    reject(ctx, "the two scores must differ by the lens term and by nothing else");
  }
}).meta({
  version: COUNTERFACTUAL_SCORE_ROW_VERSION,
  changelog: [
    {
      version: COUNTERFACTUAL_SCORE_ROW_VERSION,
      change: "Initial shape: the desk, the address, whether the run took it, the lens.",
      why: "A lens weight was a number somebody picked and no committed file priced it.",
    },
  ],
});
export type CounterfactualScoreRow = z.infer<typeof CounterfactualScoreRowSchema>;
export const CounterfactualScoreRowContract = {
  schemaVersion: COUNTERFACTUAL_SCORE_ROW_VERSION, schema: CounterfactualScoreRowSchema,
} as const;
