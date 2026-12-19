/** Which summary payloads a worker can hand to the digest publisher. */
import { createHash } from "node:crypto";
import { z } from "zod";
import {
  CountSchema, DigestItemIdSchema, SchemaVersionSchema, Sha256Schema, SlugSchema, TimestampSchema,
  reject,
} from "./primitives";
import { ItemHealthFailureCodeSchema } from "./item-health-failure.schema";

export const SUMMARY_VERSION = "2026-12-05";

const PYTHON_WHITESPACE = "[\\t-\\r\\x1c-\\x20\\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]";
const PYTHON_WHITESPACE_EXCEPT_NEWLINE = "[\\t\\x0b-\\x0d\\x1c-\\x20\\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]";
const PROSE_CONTROL_CHARACTERS = /[\x00-\x09\x0b-\x1f\x7f]/g;

export function normalizeSummaryProse(raw: string): string {
  const text = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(PROSE_CONTROL_CHARACTERS, " ");
  const blankLines = new RegExp(`\\n${PYTHON_WHITESPACE_EXCEPT_NEWLINE}*\\n${PYTHON_WHITESPACE}*`, "gu");
  const whitespace = new RegExp(`${PYTHON_WHITESPACE}+`, "gu");
  return text.split(blankLines)
    .map(block => block.split(whitespace).filter(Boolean).join(" "))
    .filter(Boolean)
    .join("\n\n");
}

function pythonAsciiJson(value: { summary: string | null; title?: string }): string {
  const json = `${JSON.stringify(value, null, 2)}\n`;
  let ascii = "";
  for (const character of json) {
    const codePoint = character.codePointAt(0)!;
    if (codePoint <= 0x7e) {
      ascii += character;
    } else if (codePoint <= 0xffff) {
      ascii += `\\u${codePoint.toString(16).padStart(4, "0")}`;
    } else {
      const scalar = codePoint - 0x10000;
      const high = 0xd800 + (scalar >> 10);
      const low = 0xdc00 + (scalar & 0x3ff);
      ascii += `\\u${high.toString(16)}\\u${low.toString(16)}`;
    }
  }
  return ascii;
}

export function deriveSummaryOutputDigest(summary: string | null, title: string | null = null): string {
  const payload = title === null ? { summary } : { summary, title };
  return createHash("sha256").update(pythonAsciiJson(payload), "utf8").digest("hex");
}

const CallCostSchema = z.strictObject({
  kind: z.enum(["summarize", "visual_plan", "label", "summarize_and_plan"]),
  prefill_ms: CountSchema.default(0),
  decode_ms: CountSchema.default(0),
  input_tokens: CountSchema.default(0),
  output_tokens: CountSchema.default(0),
  cached_tokens: CountSchema.default(0),
}).superRefine((value, ctx) => {
  if (value.cached_tokens > value.input_tokens) {
    reject(ctx, "cached_tokens cannot exceed input_tokens", ["cached_tokens"]);
  }
});

const SummaryPayloadSchema = z.preprocess(value => {
  if (value !== null && typeof value === "object" && !Array.isArray(value) && "length_action" in value) {
    const { length_action: _retired, ...current } = value;
    return current;
  }
  return value;
}, z.strictObject({
  version: SchemaVersionSchema.default(SUMMARY_VERSION),
  item_id: DigestItemIdSchema,
  url_key: Sha256Schema,
  title: z.string().min(1).max(500).nullable().default(null),
  summary: z.string().nullable().default(null).transform(value => value === null ? null : normalizeSummaryProse(value)),
  article_kind: SlugSchema.nullable().default(null),
  sentiment: SlugSchema.nullable().default(null),
  stances: z.record(SlugSchema, SlugSchema).nullable().default(null),
  raw_stances: z.record(SlugSchema, SlugSchema).nullable().default(null),
  stance_gate_open: z.boolean().nullable().default(null),
  output_digest: Sha256Schema,
  model_id: SlugSchema,
  attempt: CountSchema.min(1).default(1),
  source_truncated: z.boolean().default(false),
  input_tokens: CountSchema.default(0),
  output_tokens: CountSchema.default(0),
  duration_ms: CountSchema.default(0),
  fetch_ms: CountSchema.default(0),
  extract_ms: CountSchema.default(0),
  summarize_ms: CountSchema.default(0),
  prefill_ms: CountSchema.default(0),
  decode_ms: CountSchema.default(0),
  cached_tokens: CountSchema.default(0),
  call_1: CallCostSchema.nullable().default(null),
  call_2: CallCostSchema.nullable().default(null),
  generated_at: TimestampSchema,
  status: z.enum(["ok", "failed", "skipped"]),
  failure_code: ItemHealthFailureCodeSchema.nullable().default(null),
  failure_detail: z.string().min(1).max(500).nullable().default(null),
})).superRefine((value, ctx) => {
  if (deriveSummaryOutputDigest(value.summary, value.title) !== value.output_digest) {
    reject(ctx, "output_digest must be the digest of the published words", ["output_digest"]);
  }
  if (value.cached_tokens > value.input_tokens) {
    reject(ctx, "cached_tokens cannot exceed input_tokens", ["cached_tokens"]);
  }

  const calls = [value.call_1, value.call_2].filter(call => call !== null);
  if (calls.length > 0) {
    for (const field of ["prefill_ms", "decode_ms", "input_tokens", "output_tokens", "cached_tokens"] as const) {
      if (value[field] !== calls.reduce((total, call) => total + call[field], 0)) {
        reject(ctx, `${field} must equal the sum over the recorded calls`, [field]);
      }
    }
  }

  if (value.status === "ok") {
    if (value.summary === null || value.summary.length === 0) {
      reject(ctx, "an ok summary carries summary text", ["summary"]);
    }
    if (value.failure_detail !== null) {
      reject(ctx, "an ok summary carries no failure_detail", ["failure_detail"]);
    }
    if (value.failure_code !== null) reject(ctx, "an ok summary carries no failure_code", ["failure_code"]);
  } else {
    if (value.failure_detail === null) {
      reject(ctx, "a summary that did not land must record why", ["failure_detail"]);
    }
    if (value.title !== null) reject(ctx, "a summary that did not land publishes no title", ["title"]);
    if (value.failure_code !== null && ![
      "model_unreachable", "model_refused", "model_timed_out", "context_exceeded", "output_truncated",
      "labels_truncated", "bad_shape", "summary_too_short", "length_out_of_range", "copied_source",
      "leaked_address", "shard_out_of_time", "unknown",
    ].includes(value.failure_code)) {
      reject(ctx, "summary failure_code must belong to summarize", ["failure_code"]);
    }
  }
});

export const SummarySchema = SummaryPayloadSchema.meta({
  version: SUMMARY_VERSION,
  readCompatibility: "additive; older failure codes remain valid and the current digest length floor does not reject saved summaries; absent article_kind, sentiment, stances, raw_stances, and stance_gate_open default to null",
  changelog: [
    {
      version: "2026-12-05",
      change: "Add summary_too_short to the accepted failure vocabulary.",
      why: "A finished reply below the digest floor is distinct from a malformed reply.",
    },
    {
      version: "2026-11-28",
      change: "Add optional article_kind, sentiment, stances, raw_stances, stance_gate_open.",
      why: "Turn 1 records editorial classification with raw and post-gate stances.",
    },
    {
      version: "2026-11-17",
      change: "Removed length_action; the digest records its one call in call_2.",
      why: "Nothing writes length_action, and the call that remains is the second of two.",
    },
    {
      version: "2026-09-24",
      change: "Removed key_points, and output_digest no longer digests them.",
      why: "Nothing read them, and the decode that wrote them cost about 21 s an item.",
    },
    {
      version: "2026-09-15",
      change: "Earlier changes are in this file's git history.",
      why: "A changelog says what moved lately; git is the archive.",
    },
  ],
});

export type Summary = z.infer<typeof SummarySchema>;
