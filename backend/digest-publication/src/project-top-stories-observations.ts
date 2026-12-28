/** How do verified Top stories results become candidate-bound ledger rows? */
import { createHash } from "node:crypto";
import {
  SELECTED_TOP_STORY_ROW_VERSION, SELECTION_RUN_ROW_VERSION,
  SelectedTopStoryRowSchema, SelectionRunRowSchema, WriterIdentitySchema,
} from "@idhazh/common-contracts";
import { pythonFloat } from "@idhazh/common-contracts/python-float";
import { DigestDaySchema } from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import {
  SelectTopStoriesResponseSchema, TopStoriesPolicySchema,
} from "../../../services/cluster-stories/src/declare-top-stories-client-contracts";
import { serializeDigestDay } from "./serialize-digest-artifacts";

type Policy = ReturnType<typeof TopStoriesPolicySchema.parse>;
const FLOAT_POLICY_KEYS: ReadonlySet<keyof Policy> = new Set([
  "lead_reach_weight", "lead_today_weight", "lead_freshness_weight", "lead_article_weight",
  "lead_watched_weight", "freshness_offset_hours", "freshness_scale_hours",
  "freshness_decay_at_scale",
]);

export function digestTopStoriesPolicy(value: unknown): string {
  const policy = TopStoriesPolicySchema.parse(value);
  const keys = Object.keys(policy).sort() as (keyof Policy)[];
  const json = `{\n${keys.map(key =>
    `  "${key}": ${FLOAT_POLICY_KEYS.has(key) ? pythonFloat(policy[key]) : String(policy[key])}`,
  ).join(",\n")}\n}\n`;
  return createHash("sha256").update(json, "utf8").digest("hex");
}

export function projectTopStoriesObservations(input: {
  digestJson: string;
  selection: unknown | null;
  policy: unknown;
  writer: unknown;
}) {
  const day = DigestDaySchema.parse(JSON.parse(input.digestJson));
  if (input.digestJson !== serializeDigestDay(day)) throw new Error("Top stories requires a canonical candidate");
  const writer = WriterIdentitySchema.parse(input.writer);
  if (!writer.run_id.startsWith(`${day.date}-`)) throw new Error("Top stories writer belongs to another day");
  const chosen = input.selection === null ? null : SelectTopStoriesResponseSchema.parse(input.selection);
  if (chosen === null && day.items.some(item => item.section_id !== undefined || item.tags !== undefined)) {
    return { selected: [], run: null };
  }
  if (chosen !== null && (chosen.date !== day.date || chosen.stats.items_in !== day.items.length
    || chosen.stats.selected_count !== day.leads.length
    || chosen.leads.some((lead, index) => {
      const published = day.leads[index];
      return lead.item_id !== published?.item_id || lead.reason !== published.reason
        || lead.reason_kind !== published.reason_kind || lead.reason_subject !== published.reason_subject;
    }))) {
    throw new Error("Top stories selection differs from the candidate");
  }
  const provenance = {
    date: day.date, run_id: writer.run_id, digest_revision: day.runs.at(-1)!.n,
    digest_sha256: createHash("sha256").update(input.digestJson, "utf8").digest("hex"),
    assembly_git_sha: writer.git_sha, selection_config_sha256: digestTopStoriesPolicy(input.policy),
  };
  const byId = new Map(day.items.map(item => [item.item_id, item]));
  const selected = chosen === null ? [] : chosen.leads.map(lead => {
    const item = byId.get(lead.item_id);
    if (item === undefined) throw new Error("Top story does not belong to the candidate");
    const { reason: _reason, reason_subject: _reasonSubject, section_id, matched_subjects: _subjects, ...fields } = lead;
    return SelectedTopStoryRowSchema.parse({
      version: SELECTED_TOP_STORY_ROW_VERSION, ...provenance,
      algorithm: chosen.algorithm, algorithm_version: chosen.algorithm_version,
      leads_selected: chosen.leads.length,
      desk: item.section_id === undefined && item.tags === undefined ? section_id : null,
      ...fields,
    });
  });
  if (chosen !== null && selected.some((row, index) => row.position !== index + 1)) {
    throw new Error("Top story positions must be sequential");
  }
  const fallbackFields = {
    eligible_items: null, candidate_count: null, yesterday_overflow_count: null,
    eligible_multi_outlet_clusters: null, selected_multi_outlet_clusters: null,
    omitted_band_low: null, omitted_truncated: null, omitted_clock_not_feed: null,
    omitted_folded_into_cluster: null, omitted_degenerate_text: null,
    omitted_boilerplate_cluster: null, omitted_no_reason: null, omitted_desk_full: null,
    omitted_source_cap: null, omitted_cluster_cap: null, omitted_subject_cap: null,
    omitted_block_full: null, cutoff_score: null, best_uncapped_omitted_score: null,
    capped_above_cutoff_count: null, best_capped_score: null,
  };
  const yesterday = new Date(Date.parse(`${day.date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const fallback = {
    ...fallbackFields, items_in: day.items.length, selected_count: day.leads.length,
    real_reason_count: day.leads.filter(lead =>
      !(lead.reason.startsWith("The lead story on our ") && lead.reason.endsWith(" desk."))).length,
    from_yesterday_count: day.leads.filter(lead =>
      byId.get(lead.item_id)?.published_at?.startsWith(yesterday)).length,
    under_leading_min: day.leads.length === 0,
  };
  const run = SelectionRunRowSchema.parse({
    version: SELECTION_RUN_ROW_VERSION, ...provenance,
    selection_mode: chosen === null ? "fallback-legacy" : "api",
    algorithm: chosen?.algorithm ?? "legacy-leading-stories",
    algorithm_version: chosen?.algorithm_version ?? SELECTION_RUN_ROW_VERSION,
    ...(chosen?.stats ?? fallback),
  });
  return { selected, run };
}
