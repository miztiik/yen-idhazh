/** What the worker decided to publish for one item's visual, including render outcome. */
import { createHash } from "node:crypto";
import { z } from "zod";
import {
  CountSchema, DigestItemIdSchema, FiniteSchema, RelPathSchema, SchemaVersionSchema,
  Sha256Schema, SlugSchema, TimestampSchema, reject,
} from "./primitives";

export const VISUAL_DECISION_VERSION = "2026-11-25";

const changelog = [
  { version: "2026-11-25", change: "Record the optional reason for the model's chart choice.", why: "A model explanation is separate from a validator's outcome." },
  { version: "2026-11-18", change: "not_reachable means no table of names and figures was on offer.", why: "The call that asks about a chart is built over tables now, not over elements." },
  { version: "2026-11-11", change: "Retire the actor-grid payload while preserving historical outcome metadata.", why: "Historical outcome facts remain readable without a retired feature contract." },
  { version: "2026-10-29", change: "Record first rejection and downgrade search evidence.", why: "Attempt records need typed evidence from the decision producer." },
  { version: "2026-08-21", change: "Earlier changes are in this file's git history.", why: "A changelog says what moved lately; git is the archive." },
];

export const VisualKindSchema = z.enum(["chart", "whowhat", "none"]);
export const VisualStateSchema = z.enum(["absent", "rendered", "render_failed"]);
export const VisualNoneReasonSchema = z.enum([
  "not_reachable", "model_declined", "validation_failed", "output_budget_cut", "window_exhausted",
]);
export const VisualTypeSchema = z.enum([
  "bar", "dot", "line", "area", "scatter", "bubble", "slope", "stacked_bar",
  "pie", "histogram", "timeline", "table", "flow", "comparison", "callout",
  "quotecard", "whowhat", "keyfacts",
]);
export const VisualValidatorCheckSchema = z.enum([
  "element_exists", "semantically_compatible", "units_convertible", "roles_valid_for_type",
  "stacked_bar_exhaustive", "pie_exhaustive", "enough_data", "no_duplicate_in_role",
  "no_invented_values", "numerals_matched", "plan_version_current",
]);

const PrintableReasonSchema = z.string().superRefine((text, ctx) => {
  const words = text.trim().split(/\p{White_Space}+/u).filter(Boolean);
  if (words.length < 1 || words.length > 20) {
    reject(ctx, "model reason must be one short plain-text line");
  }
  for (const character of text) {
    if ("<>`".includes(character)) {
      reject(ctx, "model reason must be one short plain-text line");
      return;
    }
    if (
      character !== "\t"
      && /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/u.test(character)
    ) {
      reject(ctx, "model reason must be one short plain-text line");
      return;
    }
  }
});

export const ChartEvidenceSchema = z.strictObject({
  displayed_values: CountSchema,
  derived_values: CountSchema,
  trusted_values: CountSchema,
  derived_value_rate: FiniteSchema.min(0).max(1).nullable(),
  trusted_data_ratio: FiniteSchema.min(0).max(1).nullable(),
}).superRefine((evidence, ctx) => {
  if (evidence.derived_values > evidence.displayed_values || evidence.trusted_values > evidence.displayed_values) {
    reject(ctx, "derived and trusted figures must each fit inside displayed figures");
  }
  for (const [name, count, rate] of [
    ["derived_value_rate", evidence.derived_values, evidence.derived_value_rate],
    ["trusted_data_ratio", evidence.trusted_values, evidence.trusted_data_ratio],
  ] as const) {
    const expected = evidence.displayed_values ? count / evidence.displayed_values : null;
    if (rate !== expected) reject(ctx, `${name} must equal its count divided by displayed_values`, [name]);
  }
});
export type ChartEvidence = z.infer<typeof ChartEvidenceSchema>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function withoutKey(value: unknown, key: string): unknown {
  if (!isRecord(value) || !Object.hasOwn(value, key)) return value;
  return Object.fromEntries(Object.entries(value).filter(([name]) => name !== key));
}

function readVisualDecision(value: unknown): unknown {
  if (!isRecord(value)) return value;
  const withoutGrid = value.kind === "whowhat" || value.whowhat_grid == null
    ? withoutKey(value, "whowhat_grid")
    : value;
  if (!isRecord(withoutGrid)) return withoutGrid;
  if (
    withoutGrid.kind === "chart"
    && (!Object.hasOwn(withoutGrid, "drafted_chart") || withoutGrid.drafted_chart === false)
  ) return { ...withoutGrid, drafted_chart: true };
  return withoutGrid;
}

export const VisualDecisionSchema = z.preprocess(
  readVisualDecision,
  z.strictObject({
    version: SchemaVersionSchema.default(VISUAL_DECISION_VERSION),
    item_id: DigestItemIdSchema,
    url_key: Sha256Schema,
    kind: VisualKindSchema,
    rationale: z.string().min(1).max(500).nullable().default(null),
    model_reason: PrintableReasonSchema.nullable().default(null),
    spec: z.string().nullable().default(null),
    data_path: RelPathSchema.nullable().default(null),
    alt_text: z.string().min(1).max(500).nullable().default(null),
    visual_state: VisualStateSchema.default("absent"),
    model_id: SlugSchema,
    decided_at: TimestampSchema,
    decision_ms: CountSchema.nullable().default(null),
    asked_the_model: z.boolean().default(true),
    drafted_chart: z.boolean().default(false),
    none_reason: VisualNoneReasonSchema.nullable().default(null),
    failure_detail: z.string().min(1).max(500).nullable().default(null),
    chart_evidence: ChartEvidenceSchema.nullable().default(null),
    planned_type: VisualTypeSchema.nullable().default(null),
    rendered_type: VisualTypeSchema.nullable().default(null),
    downgrade_depth: CountSchema.nullable().default(null),
    deepest_downgrade_depth: CountSchema.nullable().default(null),
    rejection_reason: VisualValidatorCheckSchema.nullable().default(null),
    gate_floor_applied: z.boolean().nullable().default(null),
    marks: CountSchema.positive().nullable().default(null),
  }).superRefine((decision, ctx) => {
    if (decision.planned_type === null) {
      if (
        decision.rendered_type !== null
        || decision.downgrade_depth !== null
        || decision.marks !== null
      ) reject(ctx, "visual outcome measurements require a planned_type", ["planned_type"]);
    } else {
      if (decision.downgrade_depth === null) {
        reject(ctx, "a measured visual request records its downgrade_depth", ["downgrade_depth"]);
      } else if (decision.rendered_type === null) {
        if (decision.marks !== null) reject(ctx, "only a rendered visual records delivered marks", ["marks"]);
      } else {
        if (decision.marks === null) reject(ctx, "a rendered type records its delivered marks", ["marks"]);
        if ((decision.planned_type === decision.rendered_type) !== (decision.downgrade_depth === 0)) {
          reject(ctx, "a rendered replacement changes type and has positive downgrade_depth", ["downgrade_depth"]);
        }
      }
    }
    if (
      decision.planned_type === null
      && (
        decision.deepest_downgrade_depth !== null
        || decision.rejection_reason !== null
        || decision.gate_floor_applied !== null
      )
    ) reject(ctx, "visual attempt evidence requires a typed visual request", ["planned_type"]);
    if (
      decision.downgrade_depth !== null
      && decision.deepest_downgrade_depth !== null
      && decision.downgrade_depth > decision.deepest_downgrade_depth
    ) reject(ctx, "the selected replacement depth was reached by the ladder", ["downgrade_depth"]);
    if (
      decision.gate_floor_applied !== null
      && (decision.deepest_downgrade_depth === null || decision.deepest_downgrade_depth === 0)
    ) reject(ctx, "floor evidence requires a reached downgrade rung", ["gate_floor_applied"]);
    if (
      decision.planned_type !== null
      && ((decision.rendered_type !== null) !== (decision.visual_state === "rendered"))
    ) reject(ctx, "a measured rendered type and rendered state arrive together", ["visual_state"]);

    if (decision.kind === "none") {
      if (decision.chart_evidence !== null) {
        reject(ctx, "an item decided to nothing carries no compiled chart evidence", ["chart_evidence"]);
      }
      if (decision.spec !== null) reject(ctx, "an item decided to nothing carries no spec", ["spec"]);
      if (decision.visual_state !== "absent") {
        reject(ctx, "an item decided to nothing has no visual to be in a state about", ["visual_state"]);
      }
    } else if (decision.kind === "chart") {
      if (!decision.spec) reject(ctx, "a planned chart must carry its compiled spec", ["spec"]);
      if (decision.none_reason !== null) {
        reject(ctx, "only an item decided to nothing records the gate that refused it", ["none_reason"]);
      }
    } else {
      if (decision.spec !== null) reject(ctx, "a retired visual carries no chart spec", ["spec"]);
      if (decision.chart_evidence !== null) {
        reject(ctx, "a retired visual carries no compiled chart evidence", ["chart_evidence"]);
      }
      if (decision.none_reason !== null) {
        reject(ctx, "only an item decided to nothing records the gate that refused it", ["none_reason"]);
      }
    }

    if (decision.visual_state === "rendered") {
      if (decision.data_path === null) {
        reject(ctx, "a rendered visual must record where its marks landed", ["data_path"]);
      }
    } else if (decision.data_path !== null) {
      reject(ctx, "only a rendered visual carries a data_path", ["data_path"]);
    }
    if ((decision.visual_state === "render_failed") !== (decision.failure_detail !== null)) {
      reject(ctx, "a failed render records why, and only a failed render does", ["failure_detail"]);
    }
  }),
).meta({
  version: VISUAL_DECISION_VERSION,
  changelog,
  readCompatibility: "historical whowhat outcomes retain their metadata; their retired nested whowhat_grid payload is discarded; absent model_reason reads as null; historical versions remain unchanged",
});

export type VisualDecision = z.infer<typeof VisualDecisionSchema>;

/** Stable label join key, including for decisions written before human review. */
export function deriveVisualId(decision: Pick<VisualDecision, "item_id" | "url_key" | "decided_at">): string {
  return createHash("sha256")
    .update(["visual-id-v1", decision.item_id, decision.url_key, decision.decided_at].join("\0"), "utf8")
    .digest("hex");
}
