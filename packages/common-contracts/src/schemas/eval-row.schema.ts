/** What a saved work item's evaluation row contains, including retained ledger reads. */
import { z } from "zod";
import {
  CountSchema, DateStampSchema, DigestItemIdSchema, FiniteSchema, RunIdSchema,
  SchemaVersionSchema, Sha256Schema, SlugSchema, TimestampSchema, UrlSchema,
  reject,
} from "./primitives";

export const EVAL_ROW_VERSION = "2026-12-19";

const changelog = [
  { version: "2026-12-19", change: "Retire the coherence score from current eval rows.", why: "Adjacent-sentence cosine did not support a quality decision." },
  { version: "2026-12-08", change: "Allow an unknown source vertical for selected digest work.", why: "Source identity does not assign a content section; historical values still read." },
  { version: "2026-11-15", change: "Retire heuristic cells; new bands use faithfulness alone.", why: "Discard old cells without changing recorded bands or scorer identities." },
  { version: "2026-09-29", change: "attempt is summary_attempt; the three word counts take item-health's names.", why: "attempt meant two tries in one ledger, and one count had two names." },
  { version: "2026-08-21", change: "Earlier changes are in this file's git history.", why: "A changelog says what moved lately; git is the archive." },
];

export const EvalConfidenceBandSchema = z.enum(["high", "medium", "low"]);
export const EvalBandReasonSchema = z.enum([
  "unsupported_number", "not_scored", "lead_missing", "hedge_dropped", "faithfulness",
]);

export const DroppedCells = [
  "coverage", "new_fact_rate", "unsupported_numbers", "hedge_dropped", "extractiveness",
  "verbatim_run", "self_repetition", "coherence", "semantic_coverage", "evidential_density",
  "speculative_density", "determinism_violation",
] as const;
export const RenamedCells = {
  attempt: "summary_attempt",
  source_word_count: "source_words_before_cap",
  source_seen_word_count: "source_words",
  summary_word_count: "summary_words",
} as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readEvalRow(value: unknown): unknown {
  if (!isRecord(value)) return value;
  const migrated = Object.fromEntries(
    Object.entries(value).filter(([key]) => !(DroppedCells as readonly string[]).includes(key)),
  );
  for (const [retired, current] of Object.entries(RenamedCells)) {
    if (Object.hasOwn(migrated, retired)) {
      if (!Object.hasOwn(migrated, current)) migrated[current] = migrated[retired];
      delete migrated[retired];
    }
  }
  return migrated;
}

function roundPython(value: number, places: number): number {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  const bits = view.getBigUint64(0);
  const negative = (bits >> 63n) !== 0n;
  const exponent = Number((bits >> 52n) & 0x7ffn);
  const fraction = bits & ((1n << 52n) - 1n);
  const significand = exponent === 0 ? fraction : (1n << 52n) | fraction;
  const binaryExponent = exponent === 0 ? -1074 : exponent - 1023 - 52;
  const scale = 10n ** BigInt(places);
  let numerator = significand * scale;
  let denominator = 1n;
  if (binaryExponent >= 0) numerator <<= BigInt(binaryExponent);
  else denominator <<= BigInt(-binaryExponent);
  let quotient = numerator / denominator;
  const remainder = numerator % denominator;
  if (
    remainder * 2n > denominator
    || (remainder * 2n === denominator && quotient % 2n === 1n)
  ) quotient += 1n;
  const rounded = Number(quotient) / Number(scale);
  return negative ? -rounded : rounded;
}

export const EvalRowSchema = z.preprocess(
  readEvalRow,
  z.strictObject({
    version: SchemaVersionSchema.default(EVAL_ROW_VERSION),
    date: DateStampSchema,
    run_id: RunIdSchema,
    item_id: DigestItemIdSchema,
    url_key: Sha256Schema,
    source_url: UrlSchema,
    title: z.string().min(1).max(500),
    vertical: SlugSchema.nullable(),
    model_id: SlugSchema,
    summary_attempt: z.int().positive(),
    hhem: FiniteSchema.min(0).max(1),
    hhem_full: FiniteSchema.min(0).max(1),
    hhem_delta: FiniteSchema,
    truncation_flagged: z.boolean(),
    compression: FiniteSchema.nonnegative(),
    extraction_suspect: z.boolean().default(false),
    band: EvalConfidenceBandSchema,
    source_words_before_cap: CountSchema.nullable().default(null),
    source_words: CountSchema.default(0),
    summary_words: CountSchema,
    pipeline_fingerprint: Sha256Schema.nullable().default(null),
    output_digest: Sha256Schema,
    scorer_version: z.string().min(1),
    scored_at: TimestampSchema,
    score_ms: CountSchema.default(0),
    source_digest: Sha256Schema.nullable().default(null),
  }).superRefine((row, ctx) => {
    const expected = roundPython(row.hhem - row.hhem_full, 6);
    if (Math.abs(row.hhem_delta - expected) > 1e-9) {
      reject(ctx, "hhem_delta must be hhem - hhem_full, recomputed on read", ["hhem_delta"]);
    }
    if (row.source_words_before_cap !== null && row.source_words > row.source_words_before_cap) {
      reject(ctx, "source_words is a cut of source_words_before_cap, so it is not more", ["source_words"]);
    }
  }),
).meta({
  version: EVAL_ROW_VERSION,
  changelog,
  readCompatibility: "historical bands, versions and scorer identities remain unchanged; named retired cells are discarded; renamed fields are read under their current names with current names taking precedence; fresh publication grades hhem under the current confidence policy",
});

export type EvalRow = z.infer<typeof EvalRowSchema>;
export const EvalRowContract = {
  schema: EvalRowSchema, schemaVersion: EVAL_ROW_VERSION,
} as const;
