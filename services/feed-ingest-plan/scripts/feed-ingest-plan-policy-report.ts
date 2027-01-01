/** Which effective controls governed this invocation rather than its committed defaults? */
import { z } from "zod";
import { FeedIngestConfigSchema } from "../../../packages/common-contracts/src/index";
import { PlanControlsSchema, resolvePlanRequest } from "../src/api/plan-request";
import { resolvePolicy } from "../src/config/resolve-policy";
import { resolveRunPolicy, RunPolicyOverridesSchema } from "../src/config/resolve-run-policy";
import { FeedHistoryPolicySchema } from "../src/read-ledger-history/read-feed-history";
import { escapeMarkdown } from "../src/reporting/markdown-format";

export const WorkflowPolicySchema = z.strictObject({
  config: FeedIngestConfigSchema,
  request: PlanControlsSchema.extend(RunPolicyOverridesSchema.shape),
  history: FeedHistoryPolicySchema.extend({
    max_future_hours: z.number().finite().nonnegative(),
    published_window_days: z.int().nonnegative(),
    settled_failure_codes: z.array(z.string()),
  }),
  parser_concurrency: z.int().positive(),
});

function describeWorkerCount(
  shards: number | undefined, partition: { shard_size: number; min_shards: number; max_shards: number },
): string {
  return shards === undefined
    ? `one per ${partition.shard_size} selected articles, ${partition.min_shards} to ${partition.max_shards}`
    : String(shards);
}

export function formatWorkflowPolicy(input: unknown, selectionRan: boolean) {
  if (input === undefined) return {
    score_decimal_places: undefined,
    notice: "Effective settings were not recorded; committed defaults do not prove what this run used.",
    rows: [["Effective settings", "Not recorded", "Policy evidence unavailable"]],
  };
  const { config: recordedConfig, request: supplied, history, parser_concurrency } = WorkflowPolicySchema.parse(input);
  const config = resolveRunPolicy(recordedConfig, {
    global_age_ceiling_hours: supplied.global_age_ceiling_hours,
  });
  const availability = config.availability;
  const { global_age_ceiling_hours: _ageCeiling, ...selectionRequest } = supplied;
  const request = resolvePlanRequest(selectionRequest, config);
  const policy = resolvePolicy({ config });
  const substance = config.curate_articles.substance;
  const source = (key: keyof typeof supplied) => supplied[key] === undefined ? "configuration" : "workflow override";
  const assignmentSource = (key: "shards" | "partition_strategy") => config.partition.enabled
    ? source(key) : supplied[key] === undefined ? "partition disabled" : "ignored workflow override";
  const workers = config.partition.enabled ? describeWorkerCount(request.shards, config.partition) : "0";
  const configured = (label: string, value: string | number | boolean): [string, string, string] =>
    [label, String(value), "configuration"];
  const rows: [string, string, string][] = [
    configured("Policy config version", config.version),
    ["Article limit", String(request.article_limit), source("article_limit")],
    configured("Worker assignment enabled", config.partition.enabled),
    ["Article assignments", workers, assignmentSource("shards")],
    ["Assignment strategy", config.partition.enabled ? request.partition_strategy : "bypassed", assignmentSource("partition_strategy")],
    configured("Fetch concurrency", config.harvest.concurrency),
    configured("Fetch timeout per HTTP attempt (ms)", config.harvest.fetch_timeout_ms),
    configured("Parse deadline including queue (ms)", config.harvest.parse_timeout_ms),
    configured("Parser workers", parser_concurrency),
    configured("Raw technical minimum (full-body words)", policy.triage.min_words),
    ["Substance scoring", "Measured once and cached in the base score", "screening and selection"],
    ["Retained-word admission minimum", "None; measured zero stays eligible", "screening"],
    configured("Paragraph retention (minimum words OR sentences)",
      `${substance.substantive_paragraph_min_words} words OR ${substance.substantive_paragraph_min_sentences} sentences`),
    configured("Retained-word full-credit start (words)", substance.word_count_ramp_end),
    configured("Retained-word full-credit end (words)", substance.word_count_sweet_spot_max),
    configured("Retained-word taper end (words)", substance.word_count_plateau_start),
    configured("Length points at full credit", substance.length_scores.full),
    configured("Length points after taper", substance.long_form_floor_score),
    configured("Maximum name/number-density points", substance.entity_density_weight),
    configured("Name/number signals per sentence for full credit", substance.entity_density_full_credit),
    configured("Maximum headline deduction (points)", substance.headline_hype_penalty),
    ["Retained-word length curve", `Linear from zero words / zero points to ${substance.word_count_ramp_end} words / `
      + `${substance.length_scores.full} points; full through ${substance.word_count_sweet_spot_max} words; `
      + `linear taper to ${substance.long_form_floor_score} points at ${substance.word_count_plateau_start} words; then constant`,
      "configuration"],
    configured("Recency half-life (hours)", policy.triage.recency_half_life_hours),
    configured("Recency weight", policy.triage.recency_weight),
    configured("Estimated source authority coefficient", policy.curate_articles.source_authority_weight),
    ["Maximum known age (hours)", String(config.curate_articles.global_age_ceiling_hours), source("global_age_ceiling_hours")],
    ["Unknown age", "Eligible with null timing and zero recency points", "screening and selection"],
    ["Selection capacity", "At most the article limit or the distinct eligible URLs, whichever is smaller", "selection"],
    configured("Minimum selection score (0 to 1)", config.curate_articles.min_selection_score),
    ["Source authority", "Configured feed weight times authority coefficient; not an article-quality verdict", "selection"],
    ["Substance evidence", "Retained paragraph shape, not factual verification", "screening"],
    configured("Website squared-count penalty coefficient", config.curate_articles.diversity.lambda_domain),
    configured("Feed squared-count penalty coefficient", config.curate_articles.diversity.lambda_feed),
    configured("First-use feed bonus (points)", config.curate_articles.diversity.novelty_bonus),
    configured("Feed-status history (represented UTC days)", config.feedback.lifecycle_window_days),
    ["Availability controls", availability === undefined ? "Not recorded" : "Recorded", "configuration"],
    ...(availability === undefined ? [] : [
      configured("Consecutive failed logical checks before rest", availability.consecutive_failed_checks_before_rest),
      configured("Initial rest (hours)", availability.rest_hours),
      configured("Recovery rest after completion (hours)", availability.recovery_rest_hours),
      configured("Qualifying failed recovery checks before retirement", availability.failed_recovery_checks_before_retirement),
      configured("Minimum age since first confirmed source failure (hours)", availability.retirement_minimum_age_hours),
    ]),
    configured("Reliability history (represented UTC days)", history.reliability_window_days),
    configured("Reliability floor (fraction)", history.reliability_floor),
    configured("Article-pass adjustment enabled", config.curate_articles.source_reliability_penalty_enabled),
    configured("Request history (closed UTC days)", config.feedback.request_report_closed_days),
    configured("Discovery history (UTC days)", config.discovered_articles.lookback_days),
    configured("Prior-publication history (UTC days)", history.published_window_days),
    configured("Future-date tolerance (hours)", history.max_future_hours),
    configured("Blocked HTTP statuses", JSON.stringify(config.triage.blocked_http_statuses)),
    configured("Blocked categories", JSON.stringify(config.harvest.blocked_categories)),
    configured("URL exclusion rules", config.harvest.url_exclusions.length),
  ];
  return {
    score_decimal_places: config.workflow_reporting.score_decimal_places,
    notice: `Policy config version: ${config.version}; selection started: ${selectionRan}; `
      + `article limit: ${request.article_limit} (${source("article_limit")}); article assignments: ${workers}; `
      + `strategy: ${config.partition.enabled ? request.partition_strategy : "bypassed"}; article-pass adjustment enabled: `
      + `${config.curate_articles.source_reliability_penalty_enabled}. Substance is measured once and included in the base score. `
      + `Full settings are in Effective policy.`,
    rows,
  };
}

export function formatPolicyTable(input: unknown, selectionRan: boolean, documentationUrl?: string) {
  const policy = formatWorkflowPolicy(input, selectionRan);
  const ignored = policy.rows.filter(([, , source]) => source === "ignored workflow override").map(([setting]) => setting);
  return {
    score_decimal_places: policy.score_decimal_places,
    notice: policy.notice,
    maximum: policy.rows.find(([setting]) => setting === "Article limit")?.[1] ?? "Not recorded",
    summary: [
      "<details>", "<summary>Effective settings</summary>", "",
      "## Table G - Effective settings", "",
      ...(documentationUrl === undefined ? [] : [`[Workflow guide and policy rules](${documentationUrl})`, ""]),
      "| Id | Setting | Effective value | Source |", "| --- | --- | --- | --- |",
      ...policy.rows.map(([setting, value, source], index) =>
        `| G${index + 1} | ${escapeMarkdown(setting!)} | ${escapeMarkdown(value!)} | ${escapeMarkdown(source!)} |`),
      ...(input === undefined ? ["", "Policy evidence was not supplied; committed defaults are not evidence."] : []),
      ...(ignored.length ? ["", `Ignored workflow inputs because worker assignment is disabled: ${ignored.map(value => escapeMarkdown(value!)).join(", ")}.`] : []),
      "", "</details>",
    ].join("\n"),
  };
}
