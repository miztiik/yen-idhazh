/** File the actual visual decision as its own immutable Python-compatible observation. */
import { WriterIdentitySchema } from "@idhazh/common-contracts";
import type { WriterIdentity } from "@idhazh/common-contracts";
import { ItemHealthRowSchema } from "@idhazh/common-contracts/schemas/item-health-row";
import type { ItemHealthRow } from "@idhazh/common-contracts/schemas/item-health-row";
import { deriveVisualId, VisualDecisionSchema } from "@idhazh/common-contracts/schemas/visual-decision";
import type { VisualDecision } from "@idhazh/common-contracts/schemas/visual-decision";
import { VisualAttemptRowSchema, VISUAL_ATTEMPT_ROW_VERSION } from "@idhazh/common-contracts/schemas/visual-attempt-row";
import type { VisualAttemptRow } from "@idhazh/common-contracts/schemas/visual-attempt-row";
import { persistLedger } from "@idhazh/ledger-file-writer";
import type { LedgerRegistration, LedgerSettings } from "@idhazh/ledger-file-writer";
import type { DigestVisualExtractionHealth } from "@idhazh/visuals";
import { digestVisualAttemptWriter } from "../../digest-publisher/src/derive-work-receipt-scopes";

const familyOf: Record<NonNullable<VisualDecision["planned_type"]>, VisualAttemptRow["family"]> = {
  bar: "chart", dot: "chart", line: "chart", area: "chart", scatter: "chart",
  bubble: "chart", slope: "chart", stacked_bar: "chart", pie: "chart",
  histogram: "chart", timeline: "chart", table: "composition", flow: "diagram",
  comparison: "infographic", callout: "infographic", quotecard: "infographic",
  whowhat: "infographic", keyfacts: "infographic",
};

export function projectDigestVisualAttempt(input: {
  date: string;
  writer: WriterIdentity;
  visual: VisualDecision;
  health: ItemHealthRow;
  /** What the extraction step found in the article; null when it had no text to read. */
  extraction: Pick<DigestVisualExtractionHealth, "element_class" | "elements_found"> | null;
}): VisualAttemptRow {
  const writer = WriterIdentitySchema.parse(input.writer);
  const visual = VisualDecisionSchema.parse(input.visual);
  const health = ItemHealthRowSchema.parse(input.health);
  const visualId = deriveVisualId(visual);
  if (
    writer.pipeline_name !== "digest" || writer.task_name !== "work" || writer.job !== "work"
    || health.date !== input.date || health.run_id !== writer.run_id || health.item_id !== visual.item_id
    || health.url_key !== visual.url_key || health.machine_shard !== writer.shard
  ) throw new Error("Digest visual attempt does not match the sealed health and Work identity");
  return VisualAttemptRowSchema.parse({
    date: input.date,
    run_id: writer.run_id,
    item_id: visual.item_id,
    decision: visual.drafted_chart || visual.planned_type !== null ? "visual" : "none",
    none_reason: visual.none_reason,
    model_reason: visual.model_reason,
    rejection_reason: visual.rejection_reason,
    potential_primary: input.extraction?.element_class ?? null,
    family: visual.planned_type === null ? null : familyOf[visual.planned_type],
    elements_found: input.extraction?.elements_found ?? null,
    downgrade_depth: visual.deepest_downgrade_depth,
    marks: visual.marks,
    state: visual.visual_state,
    visual_id: visualId,
    planned_type: visual.planned_type,
    rendered_type: visual.rendered_type,
    gate_floor_applied: visual.gate_floor_applied,
  });
}

export async function recordDigestVisualAttempt(input: Parameters<typeof projectDigestVisualAttempt>[0] & {
  stateRoot: string;
  registration: LedgerRegistration;
  ledgerSettings: LedgerSettings;
}) {
  const row = projectDigestVisualAttempt(input);
  if (row.visual_id === null) throw new Error("A new visual attempt must have its decision identity");
  return persistLedger({
    ledger: "visual-design-attempts",
    rowContract: { schema: VisualAttemptRowSchema, schemaVersion: VISUAL_ATTEMPT_ROW_VERSION },
    outputRoot: input.stateRoot,
    registryEntry: input.registration,
    ledgerSettings: input.ledgerSettings,
    writerContext: digestVisualAttemptWriter(input.writer, row.visual_id),
    period: { tier: "raw", covers: input.date },
    rows: [row],
  });
}
