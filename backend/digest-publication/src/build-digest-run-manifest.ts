/** How is one run reconciled with the edition's existing run manifest? */
import { z } from "zod";
import {
  DigestDaySchema,
} from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import {
  RunManifestSchema, RunRecordSchema, RUN_MANIFEST_VERSION,
} from "../../../packages/common-contracts/src/schemas/digest-run-manifest.schema";
import {
  ChartEvidenceSchema, VisualDecisionSchema,
} from "../../../packages/common-contracts/src/schemas/visual-decision.schema";
import type { AssembleDigestDayResult } from "./digest-day-assembly.types";

type Day = z.infer<typeof DigestDaySchema>;
type Decision = z.infer<typeof VisualDecisionSchema>;
type RecordFields = Omit<z.output<typeof RunRecordSchema>,
  "run_id" | "n" | "status" | "items_planned" | "items_succeeded" | "items_failed"
  | "items_skipped" | "items_routed" | "items_prefiltered" | "route_ms"
  | "charts_drafted" | "chart_evidence">;

function chartEvidence(day: Day, run: number, decisions: readonly Decision[]) {
  const byItem = new Map(decisions.map(decision => [decision.item_id, decision]));
  let displayed = 0;
  let derived = 0;
  let trusted = 0;
  for (const item of day.items) {
    if ((item.updated_by_run ?? item.introduced_by_run) !== run
      || item.same_story_as !== null || item.visual?.kind !== "chart"
      || item.visual.state !== "rendered") continue;
    const decision = byItem.get(item.item_id);
    if (!decision || decision.visual_state !== "rendered" || decision.data_path !== item.visual.data_path
      || decision.chart_evidence === null) return null;
    displayed += decision.chart_evidence.displayed_values;
    derived += decision.chart_evidence.derived_values;
    trusted += decision.chart_evidence.trusted_values;
  }
  return ChartEvidenceSchema.parse({
    displayed_values: displayed, derived_values: derived, trusted_values: trusted,
    derived_value_rate: displayed ? derived / displayed : null,
    trusted_data_ratio: displayed ? trusted / displayed : null,
  });
}

export function buildDigestRunManifest(input: {
  assembly: AssembleDigestDayResult;
  previous?: unknown | null;
  record: RecordFields;
  decisions: readonly unknown[];
}) {
  const { assembly } = input;
  const day = DigestDaySchema.parse(assembly.day);
  if (day.date !== assembly.date) throw new Error("manifest and edition name different days");
  const previous = input.previous == null ? null : RunManifestSchema.parse(input.previous);
  if (previous !== null && previous.date !== day.date) {
    throw new Error("prior manifest belongs to another day");
  }
  const decisions = input.decisions.map(value => VisualDecisionSchema.parse(value));
  const ordinal = day.runs.find(run => run.run_id === assembly.runId)?.n ?? day.runs.at(-1)!.n + 1;
  const times = decisions.flatMap(decision => decision.decision_ms === null ? [] : [decision.decision_ms]);
  const record = RunRecordSchema.parse({
    ...input.record,
    run_id: assembly.runId,
    n: ordinal,
    status: day.partial ? "partial" : "completed",
    items_planned: assembly.itemsPlanned,
    items_succeeded: assembly.itemsSucceeded,
    items_failed: assembly.itemsFailed,
    items_skipped: assembly.itemsSkipped,
    items_routed: decisions.length,
    items_prefiltered: decisions.filter(decision => !decision.asked_the_model).length,
    route_ms: times.length ? times.reduce((sum, value) => sum + value, 0) : null,
    charts_drafted: decisions.filter(decision => decision.drafted_chart).length,
    chart_evidence: chartEvidence(day, ordinal, decisions),
  });
  const ordinals = new Map(day.runs.map(run => [run.run_id, run.n]));
  const runs = (previous?.runs ?? []).map(held => {
    const n = ordinals.get(held.run_id) ?? held.n;
    return n === ordinal ? record : { ...held, n };
  });
  if (!runs.some(run => run.n === ordinal)) runs.push(record);
  return RunManifestSchema.parse({ version: RUN_MANIFEST_VERSION, date: day.date, runs });
}
