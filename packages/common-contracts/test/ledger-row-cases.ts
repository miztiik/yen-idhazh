/** Which rows must each ledger row contract accept or refuse? */

export type RowCase = {
  readonly name: string;
  readonly row: Readonly<Record<string, unknown>>;
  readonly accepted: boolean;
};
export type LedgerRowCases = {
  /** The persisted field order, which is the physical column order. */
  readonly fieldOrder: readonly string[];
  readonly cases: readonly RowCase[];
};

type Cells = Readonly<Record<string, unknown>>;

// An explicit undefined takes the key out, so a case can name a missing cell.
function rowWith(base: Cells, change: Cells): Readonly<Record<string, unknown>> {
  return Object.fromEntries(Object.entries({ ...base, ...change }).filter(([, value]) => value !== undefined));
}

function casesFor(base: Cells) {
  const accept = (name: string, change: Cells = {}): RowCase => ({ name, row: rowWith(base, change), accepted: true });
  const refuse = (name: string, change: Cells): RowCase => ({ name, row: rowWith(base, change), accepted: false });
  return { accept, refuse };
}

const SHA = "a".repeat(64);
const COMMIT = "c".repeat(40);

const seen = {
  version: "2026-08-31", url_key: SHA, first_seen_at: "2026-11-29T12:00:00Z", first_seen_run: "2026-11-29-1",
};
const seenCases = casesFor(seen);

const retirement = {
  version: "2026-09-17", feed_id: "example-feed", endpoint_key: SHA, retired_on: "2026-11-19",
  decided_by_run: "2026-11-19-2", cause: "http_410",
  evidence_run_ids: ["2026-11-18-4", "2026-11-19-1"], evidence_dates: [],
};
const retirementCases = casesFor(retirement);
const lowYield = { cause: "low_yield", evidence_run_ids: [], evidence_dates: ["2026-11-17", "2026-11-18"] };

const prune = {
  version: "2026-12-24", date: "2026-11-02", run_id: "2026-11-02-7", policy_months: 13,
  max_deletes_per_run: 200, dry_run: false, cutoff_date: "2025-10-02", window_start: "2025-09-01",
  window_end: "2025-09-30", candidates_found: 250, deleted: 200, skipped_by_fuse: 50, fuse_tripped: true,
  bytes_reclaimed: 4096, oldest_kept: "2025-10-01", payload_bytes_before: 10000, payload_bytes_after: 5904,
};
const pruneCases = casesFor(prune);
const dryRun = { dry_run: true, deleted: 0, bytes_reclaimed: 0, payload_bytes_after: 10000 };
const switchedOff = {
  policy_months: -1, cutoff_date: null, window_start: null, window_end: null, candidates_found: 0,
  deleted: 0, skipped_by_fuse: 0, fuse_tripped: false, bytes_reclaimed: 0, payload_bytes_after: 10000,
};

const score = {
  version: "2026-09-14T11:00", date: "2026-11-02", run_id: "2026-11-02-7", vertical: "tech", url_key: "k1",
  taken: true, lens_id: "cost-of-living", lens_bonus: 0.5, lens_multiplier: 2.0,
  score_committed: 3.25, score_counterfactual: 3.75,
};
const scoreCases = casesFor(score);

const pages = {
  version: "2026-11-29", date: "2026-12-05", workflow_run_id: 50797676389, workflow_run_attempt: 1,
  trigger_event: "workflow_run", target_sha: COMMIT, recorded_at_utc: "2026-12-05T10:20:30Z",
  publish_decided: true, decision_reason: "ci_verified_data_only", outcome: "deployed",
  decide_conclusion: "success", build_conclusion: "success", deploy_conclusion: "success",
  site_bytes: 123456, site_files: 321,
};
const pagesCases = casesFor(pages);
const skippedByDecide = {
  outcome: "skipped_by_decide", publish_decided: false, build_conclusion: "skipped",
  deploy_conclusion: "skipped", site_bytes: null, site_files: null,
};

const live = {
  version: "2026-11-29", date: "2026-12-05", workflow_run_id: 50793808535, workflow_run_attempt: 1,
  trigger_event: "workflow_run", source_git_sha: COMMIT, recorded_at_utc: "2026-12-05T10:20:30Z",
  duration_ms: 61000, status: "pushed", consented_ledger_count: 24, ledgers_packed: 24, ledgers_changed: 3,
  files_packed: 200, rows_packed: 5000, bytes_packed: 1000000, set_aside_count: 0, failed_ledger_count: 0,
};
const liveCases = casesFor(live);

const published = {
  version: "2026-09-12T18:40", url_key: SHA, published_on: "2026-11-29", item_id: "tech-0123456789abcdef",
};
const publishedCases = casesFor(published);

const quality = {
  version: "2026-12-26", date: "2026-12-26", run_id: "2026-12-26-42", window_from: "2026-12-12", window_to: "2026-12-25",
  fit_reason: null, fitted_on: "2026-12-20", settings_version: "2026-12-25", encoder_preset_sha256: SHA,
  stories: 100, story_groups: 90, topics: 4, events: 80, multi_report_events: 8, outlier_share: 0.2,
  silhouette: 0.4, dbcv: 0.3, coherence_cv: 0.6, keyword_diversity: 0.8, largest_topic_share: 0.1,
  label_faithfulness: 0.7, label_parse_rate: 1, digest_pass_rate: 0.9, new_unassigned_share: 0.1,
  near_copy_pairs: 3, related_pairs: 20, multi_day_events: 5, events_longer_than_join_window: 1,
  longest_event_days: 6, repeated_headline_events: 1, labelled_reports: 10, labelled_same_pairs: 4,
  labelled_different_pairs: 5, b_cubed_precision: 0.9, b_cubed_recall: 0.8, b_cubed_f1: 0.85, ceaf_e_f1: 0.8,
  wrong_join_share: 0.1, missed_join_share: 0.2, next_day_wrong_join_share: 0.1, next_day_missed_join_share: null,
  near_copy_precision: null, near_copy_labelled_pairs: 0,
};
const qualityCases = casesFor(quality);

const metric = {
  version: "2026-12-27", date: "2026-12-27", run_id: "2026-12-27-42", metric_id: "events_across_topics",
  metric_version: "2026-12-27", level: "tree", population: "live", numerator: 42, denominator: 647,
  interval_low: null, interval_high: null, setting_digest: SHA, judge_fingerprint: null,
};
const metricCases = casesFor(metric);

const subject = { story_key: SHA, day: "2026-12-26", role: "first", story_cluster_id: "cluster-1", event_id: "event-1" };
const treeCase = {
  version: "2026-12-28", date: "2026-12-27", run_id: "2026-12-27-42",
  case_id: "0b1c2d3e-4f50-5a6b-8c7d-9e0f1a2b3c4d", task: "same_occurrence",
  subject_ids: [subject, { ...subject, story_key: "b".repeat(64), role: "second" }],
  features: [{ name: "joined", value: 1 }], day_gap: 0, sampling_probability: 0.25, planted_expected: null,
  window: "live",
};
const treeCaseCases = casesFor(treeCase);

const treeVerdict = {
  version: "2026-12-27", date: "2026-12-27", run_id: "2026-12-27-7", case_id: "planted-syndicated-copy",
  judge_model: "qwen3-8-9b", prompt_digest: SHA, answer: "YES", answer_swapped: "YES", readings_agree: true,
  decode_seconds: 120.5,
};
const treeVerdictCases = casesFor(treeVerdict);

const trial = {
  version: "2026-12-27", date: "2026-12-27", run_id: "2026-12-27-42",
  trial_id: "0b1c2d3e-4f50-5a6b-8c7d-9e0f1a2b3c4d", level: "event", setting: '{"events":{"link_similarity":0.86}}',
  setting_digest: SHA, gain: 0.02, gain_low: 0.01, gain_high: 0.03, status: "active", reason: "gain shown",
};
const trialCases = casesFor(trial);

/** One entry per contract object; the key is the contract's export name. */
const thinkleRun = {
  version: "2026-12-31", date: "2026-12-31", run_id: "2026-12-31-1", status: "passed", block_reason: null,
  items_in_day: 700, items_set_aside: 200, items_eligible: 500, items_sent: 1, pick_by: "model",
  picks: ["article-zm2qj1pzg3fdg1hz"], pick_reason: "A promise does not match what happens.",
  written_item_id: "article-zm2qj1pzg3fdg1hz", writes: 1, names_flagged: 0, is_satire: true, punches_down: false,
  hidden_adds: true, funny: 2 / 3, bite: 1, clarity: 1, fit: 1, composite: 0.88, writer_model: "qwen3-8-9b",
  judge_model: "qwen3-8-9b", seconds_rank: 1.5, seconds_pick: 700, seconds_write: 750, seconds_judge: 400,
  stories: [{
    item_id: "article-zm2qj1pzg3fdg1hz", title: "City says reports take seconds and repairs take months",
    event_id: null, rank: 1, shown_position: 1, factors: [{ name: "coverage", value: 0.5 }], score: 0.5, rating: 1,
  }],
  items_screened: 450, seconds_screen: 600,
};
const thinkleCases = casesFor(thinkleRun);

// The rating row's own rules are in summary-quality-rows.test.ts.
const rating = {
  version: "2027-01-02", date: "2027-01-02", run_id: "2027-01-03-1", case_kind: "article", item_id: "ai-01",
  digest_run_id: "2027-01-02-2", length_bucket: "medium", judge_model_id: "judge-model", instrument_id: "prompts-a",
  consistency: 2, informativeness: 2, coherence: 2, fluency: 2, sentences_total: 4, sentences_unsupported: 0,
  key_facts_total: 4, key_facts_kept: 4, consistency_reason: null, informativeness_reason: null,
  coherence_reason: null, fluency_reason: null, missed_faults: null, skip_reason: null,
};
const ratingCases = casesFor(rating);

export const LEDGER_ROW_CASES: Readonly<Record<string, LedgerRowCases>> = {
  SeenRowContract: {
    fieldOrder: ["version", "url_key", "first_seen_at", "first_seen_run"],
    cases: [
      seenCases.accept("a complete row"),
      seenCases.accept("an unstamped row takes the current stamp", { version: undefined }),
      seenCases.accept("an older stamp still reads", { version: "2026-08-22T11:00" }),
      seenCases.refuse("a removed field is refused, never ignored", { canonical_url: "https://example.org/a" }),
      seenCases.refuse("a missing address", { url_key: undefined }),
      seenCases.refuse("a short address", { url_key: "a".repeat(63) }),
      seenCases.refuse("an instant with milliseconds", { first_seen_at: "2026-11-29T12:00:00.000Z" }),
      seenCases.refuse("an instant with no zone", { first_seen_at: "2026-11-29T12:00:00" }),
      seenCases.refuse("a run id with no counter", { first_seen_run: "2026-11-29" }),
      seenCases.refuse("a stamp that is not a date", { version: "v1" }),
    ],
  },
  FeedRetirementRowContract: {
    fieldOrder: [
      "version", "feed_id", "endpoint_key", "retired_on", "decided_by_run", "cause",
      "evidence_run_ids", "evidence_dates",
    ],
    cases: [
      retirementCases.accept("a 410 retirement names runs"),
      retirementCases.accept("a low-yield retirement names days", lowYield),
      retirementCases.accept("an unstamped row takes the current stamp", { version: undefined }),
      retirementCases.refuse("a 410 with no evidence cell at all", { evidence_run_ids: undefined }),
      retirementCases.refuse("a 410 also naming days", { evidence_dates: ["2026-11-17"] }),
      retirementCases.refuse("a low yield naming no days", { ...lowYield, evidence_dates: [] }),
      retirementCases.refuse("a low yield also naming runs", { ...lowYield, evidence_run_ids: ["2026-11-19-1"] }),
      retirementCases.refuse("one run counted twice", { evidence_run_ids: ["2026-11-19-1", "2026-11-19-1"] }),
      retirementCases.refuse("one day counted twice", { ...lowYield, evidence_dates: ["2026-11-17", "2026-11-17"] }),
      retirementCases.refuse("a cause outside the two", { cause: "soft_404" }),
      retirementCases.refuse("a feed id that is not a slug", { feed_id: "Example Feed" }),
      retirementCases.refuse("an evidence entry that is not a run id", { evidence_run_ids: ["2026-11-19"] }),
      retirementCases.refuse("an evidence entry that is not a day", { ...lowYield, evidence_dates: ["2026-11"] }),
      retirementCases.refuse("an unknown cell", { reason: "gone" }),
    ],
  },
  VisualPruneRowContract: {
    fieldOrder: [
      "version", "date", "run_id", "policy_months", "max_deletes_per_run", "dry_run", "cutoff_date",
      "window_start", "window_end", "candidates_found", "deleted", "skipped_by_fuse", "fuse_tripped",
      "bytes_reclaimed", "oldest_kept", "payload_bytes_before", "payload_bytes_after",
    ],
    cases: [
      pruneCases.accept("a live pass whose fuse held candidates back"),
      pruneCases.accept("a dry pass reports what the fuse would hold back", dryRun),
      pruneCases.accept("a switched-off policy", switchedOff),
      pruneCases.accept("a live pass that cleared its backlog", {
        candidates_found: 200, skipped_by_fuse: 0, fuse_tripped: false,
      }),
      pruneCases.accept("a window that is one day", { window_start: "2025-09-01", window_end: "2025-09-01" }),
      pruneCases.accept("an unstamped row takes the current stamp", { version: undefined }),
      pruneCases.accept("a row written before the window cells", {
        version: "2026-09-06T13:00", window_start: undefined, window_end: undefined,
      }),
      pruneCases.refuse("a fuse flag that disagrees with the skipped count", { fuse_tripped: false }),
      pruneCases.refuse("a switched-off policy that names a cutoff", { ...switchedOff, cutoff_date: "2025-10-02" }),
      pruneCases.refuse("a live policy with no cutoff", { cutoff_date: null }),
      pruneCases.refuse("a window with one end", { window_end: null }),
      pruneCases.refuse("a window with the other end only", { window_start: null }),
      pruneCases.refuse("a window that ends before it starts", { window_start: "2025-09-30", window_end: "2025-09-01" }),
      pruneCases.refuse("a cleanup that grew its tree", { payload_bytes_after: 10001, bytes_reclaimed: 0 }),
      pruneCases.refuse("reclaimed bytes that are not the difference", { bytes_reclaimed: 4095 }),
      pruneCases.refuse("a dry pass that deleted", { ...dryRun, deleted: 200 }),
      pruneCases.refuse("a dry pass that reclaimed bytes", { dry_run: true, deleted: 0 }),
      pruneCases.refuse("a live pass whose parts do not add up", { deleted: 199 }),
      pruneCases.refuse("a policy below the off value", { policy_months: -2 }),
      pruneCases.refuse("a missing dry-run flag", { dry_run: undefined }),
      pruneCases.refuse("an unknown cell", { files_deleted: 200 }),
    ],
  },
  CounterfactualScoreRowContract: {
    fieldOrder: [
      "version", "date", "run_id", "vertical", "url_key", "taken", "lens_id", "lens_bonus",
      "lens_multiplier", "score_committed", "score_counterfactual",
    ],
    cases: [
      scoreCases.accept("a lens that moved the score"),
      scoreCases.accept("no lens, one score", {
        lens_id: "", lens_bonus: 0, score_counterfactual: 3.25,
      }),
      scoreCases.accept("a missing lens id defaults to none", {
        lens_id: undefined, lens_bonus: 0, score_counterfactual: 3.25,
      }),
      scoreCases.accept("rounding just inside the tolerance", { score_counterfactual: 3.7500019 }),
      scoreCases.accept("an unstamped row takes the current stamp", { version: undefined }),
      scoreCases.refuse("a bonus with no lens named", { lens_id: "" }),
      scoreCases.refuse("a lens worth nothing", { lens_bonus: 0, score_counterfactual: 3.25 }),
      scoreCases.refuse("rounding just past the tolerance", { score_counterfactual: 3.7500021 }),
      scoreCases.refuse("scores that differ by more than the lens term", { score_counterfactual: 3.752 }),
      scoreCases.refuse("scores that differ by less than the lens term", { score_counterfactual: 3.248 }),
      scoreCases.refuse("a negative bonus", { lens_id: "cost-of-living", lens_bonus: -0.5, score_counterfactual: 3.25 }),
      scoreCases.refuse("a multiplier of zero", { lens_multiplier: 0, score_counterfactual: 3.25 }),
      scoreCases.refuse("a negative multiplier", { lens_multiplier: -1, score_counterfactual: 2.25 }),
      scoreCases.refuse("an empty desk", { vertical: "" }),
      scoreCases.refuse("an empty address key", { url_key: "" }),
      scoreCases.refuse("a missing taken flag", { taken: undefined }),
      scoreCases.refuse("an unknown cell", { rank: 1 }),
    ],
  },
  PagesPublicationRowContract: {
    fieldOrder: [
      "version", "date", "workflow_run_id", "workflow_run_attempt", "trigger_event", "target_sha",
      "recorded_at_utc", "publish_decided", "decision_reason", "outcome", "decide_conclusion",
      "build_conclusion", "deploy_conclusion", "site_bytes", "site_files",
    ],
    cases: [
      pagesCases.accept("a deployed run"),
      pagesCases.accept("a run the gate skipped", skippedByDecide),
      pagesCases.accept("a cancelled run before decide finished", {
        outcome: "cancelled", publish_decided: null, decide_conclusion: "cancelled",
        build_conclusion: "not_run", deploy_conclusion: "not_run", site_bytes: null, site_files: null,
      }),
      pagesCases.accept("a date that is not the UTC day of the instant", { date: "2026-12-04" }),
      pagesCases.accept("a leap day", { date: "2028-02-29", recorded_at_utc: "2028-02-29T00:00:00Z" }),
      pagesCases.accept("an unstamped row takes the current stamp", { version: undefined }),
      pagesCases.refuse("a size with no file count", { site_files: null }),
      pagesCases.refuse("a file count with no size", { site_bytes: null }),
      pagesCases.refuse("a deployed run whose deploy did not succeed", { deploy_conclusion: "failure" }),
      pagesCases.refuse("a skip while decide approved", { ...skippedByDecide, publish_decided: true }),
      pagesCases.refuse("a skip with no recorded decision", { ...skippedByDecide, publish_decided: null }),
      pagesCases.refuse("a skip while decide failed", { ...skippedByDecide, decide_conclusion: "failure" }),
      pagesCases.refuse("a day that does not exist", { date: "2026-02-30" }),
      pagesCases.refuse("a leap day in a common year", { date: "2026-02-29" }),
      pagesCases.refuse("a month past December", { date: "2026-13-01" }),
      pagesCases.refuse("an hour past the day", { recorded_at_utc: "2026-12-05T25:00:00Z" }),
      pagesCases.refuse("a minute past the hour", { recorded_at_utc: "2026-12-05T10:60:00Z" }),
      pagesCases.refuse("a second past the minute", { recorded_at_utc: "2026-12-05T10:20:60Z" }),
      pagesCases.refuse("an instant with milliseconds", { recorded_at_utc: "2026-12-05T10:20:30.000Z" }),
      pagesCases.refuse("a run id of zero", { workflow_run_id: 0 }),
      pagesCases.refuse("an attempt of zero", { workflow_run_attempt: 0 }),
      pagesCases.refuse("a short commit", { target_sha: "c".repeat(39) }),
      pagesCases.refuse("a trigger outside the vocabulary", { trigger_event: "push" }),
      pagesCases.refuse("a reason outside the vocabulary", { decision_reason: "because" }),
      pagesCases.refuse("an outcome outside the vocabulary", { outcome: "published" }),
      pagesCases.refuse("a conclusion outside the vocabulary", { build_conclusion: "neutral" }),
      pagesCases.refuse("a negative size", { site_bytes: -1 }),
      pagesCases.refuse("an unknown cell", { environment: "github-pages" }),
    ],
  },
  LiveTelemetryRunRowContract: {
    fieldOrder: [
      "version", "date", "workflow_run_id", "workflow_run_attempt", "trigger_event", "source_git_sha",
      "recorded_at_utc", "duration_ms", "status", "consented_ledger_count", "ledgers_packed",
      "ledgers_changed", "files_packed", "rows_packed", "bytes_packed", "set_aside_count",
      "failed_ledger_count",
    ],
    cases: [
      liveCases.accept("a pushed run"),
      liveCases.accept("a local run has no workflow run id", { workflow_run_id: 0, trigger_event: "local" }),
      liveCases.accept("a partial failure with a set-aside file", { status: "partial_failure", set_aside_count: 2 }),
      liveCases.accept("a partial failure with a failed ledger", { status: "partial_failure", failed_ledger_count: 1 }),
      liveCases.accept("an unchanged run", { status: "unchanged", ledgers_changed: 0 }),
      liveCases.accept("a failed run with no counts to explain", { status: "failed", ledgers_packed: 0, ledgers_changed: 0 }),
      liveCases.accept("every ledger packed and changed", { ledgers_packed: 24, ledgers_changed: 24 }),
      liveCases.accept("an unstamped row takes the current stamp", { version: undefined }),
      liveCases.refuse("more ledgers packed than consented", { ledgers_packed: 25 }),
      liveCases.refuse("more ledgers changed than packed", { ledgers_packed: 2, ledgers_changed: 3 }),
      liveCases.refuse("a partial failure with no fault", { status: "partial_failure" }),
      liveCases.refuse("a pushed run with a set-aside file", { set_aside_count: 1 }),
      liveCases.refuse("a pushed run with a failed ledger", { failed_ledger_count: 1 }),
      liveCases.refuse("an unchanged run that changed a ledger", { status: "unchanged" }),
      liveCases.refuse("an attempt of zero", { workflow_run_attempt: 0 }),
      liveCases.refuse("a negative run id", { workflow_run_id: -1 }),
      liveCases.refuse("a day that does not exist", { date: "2026-04-31" }),
      liveCases.refuse("a second past the minute", { recorded_at_utc: "2026-12-05T23:59:60Z" }),
      liveCases.refuse("a trigger outside the vocabulary", { trigger_event: "push" }),
      liveCases.refuse("a status outside the vocabulary", { status: "ok" }),
      liveCases.refuse("a short commit", { source_git_sha: "d".repeat(39) }),
      liveCases.refuse("a negative duration", { duration_ms: -1 }),
      liveCases.refuse("an unknown cell", { ledgers_skipped: 1 }),
    ],
  },
  StrictPublishedRowContract: {
    fieldOrder: ["version", "url_key", "published_on", "item_id"],
    cases: [
      publishedCases.accept("a published item"),
      publishedCases.accept("an unstamped row takes the current stamp", { version: undefined }),
      publishedCases.accept("the older decimal item id", { item_id: "tech-0042" }),
      publishedCases.refuse("a removed field is refused, never ignored", { canonical_url: "https://example.org/a" }),
      publishedCases.refuse("an item id with a symbol Crockford drops", { item_id: "tech-0123456789abcdeu" }),
      publishedCases.refuse("an item id with no suffix", { item_id: "tech" }),
      publishedCases.refuse("a short address", { url_key: "a".repeat(63) }),
      publishedCases.refuse("a day with a time", { published_on: "2026-11-29T00:00:00Z" }),
    ],
  },
  TopicQualityRowContract: {
    fieldOrder: [
      "version", "date", "run_id", "window_from", "window_to", "fit_reason", "fitted_on", "settings_version",
      "encoder_preset_sha256", "stories", "story_groups", "topics", "events", "multi_report_events",
      "outlier_share", "silhouette", "dbcv", "coherence_cv", "keyword_diversity", "largest_topic_share",
      "label_faithfulness", "label_parse_rate", "digest_pass_rate", "new_unassigned_share", "near_copy_pairs",
      "related_pairs", "multi_day_events", "events_longer_than_join_window", "longest_event_days",
      "repeated_headline_events", "labelled_reports", "labelled_same_pairs", "labelled_different_pairs",
      "b_cubed_precision", "b_cubed_recall", "b_cubed_f1", "ceaf_e_f1", "wrong_join_share", "missed_join_share",
      "next_day_wrong_join_share", "next_day_missed_join_share", "near_copy_precision", "near_copy_labelled_pairs",
    ],
    cases: [
      qualityCases.accept("a measured run"),
      qualityCases.accept("a fit whose new-story share is unmeasured", { fit_reason: "drift", new_unassigned_share: null }),
      qualityCases.accept("a run whose replay did not happen", {
        labelled_reports: null, labelled_same_pairs: null, labelled_different_pairs: null, b_cubed_f1: null,
      }),
      qualityCases.accept("an unstamped row takes the current stamp", { version: undefined }),
      qualityCases.refuse("a share above one", { b_cubed_f1: 1.5 }),
      qualityCases.refuse("an unknown fit reason", { fit_reason: "manual" }),
      qualityCases.refuse("a negative count", { longest_event_days: -1 }),
      qualityCases.refuse("an unknown cell", { nmi: 0.5 }),
    ],
  },
  TopicMetricsRowContract: {
    fieldOrder: [
      "version", "date", "run_id", "metric_id", "metric_version", "level", "population", "numerator", "denominator",
      "interval_low", "interval_high", "setting_digest", "judge_fingerprint",
    ],
    cases: [
      metricCases.accept("a code measure of the live tree"),
      metricCases.accept("a judged replay with its interval", {
        metric_id: "event_b_cubed_f1", level: "event", population: "holdout", numerator: 0.8, denominator: 1,
        interval_low: 0.7, interval_high: 0.9, judge_fingerprint: "model prompt",
      }),
      metricCases.accept("an unstamped row takes the current stamp", { version: undefined }),
      metricCases.refuse("nothing to average over", { numerator: 0, denominator: 0 }),
      metricCases.refuse("one bound of an interval", { interval_low: 0.1 }),
      metricCases.refuse("an interval the wrong way round", { interval_low: 0.9, interval_high: 0.1 }),
      metricCases.refuse("an unknown population", { population: "test" }),
      metricCases.refuse("an id that is not a metric name", { metric_id: "Events across topics" }),
      metricCases.refuse("an unknown cell", { story_count: 1 }),
    ],
  },
  TopicTreeCasesRowContract: {
    fieldOrder: [
      "version", "date", "run_id", "case_id", "task", "subject_ids", "features", "day_gap", "sampling_probability",
      "planted_expected", "window", "topic_name", "claim",
    ],
    cases: [
      treeCaseCases.accept("two drawn reports"),
      treeCaseCases.accept("a planted case names its answer and no published story", {
        case_id: "planted-syndicated-copy", subject_ids: [], features: [], planted_expected: "YES",
      }),
      treeCaseCases.accept("a name check names its topic and asks about one report", {
        task: "name_coverage", subject_ids: [{ ...subject, role: "held_out" }], topic_name: "River Flooding",
      }),
      treeCaseCases.accept("a row written before the claim column", { version: "2026-12-28" }),
      treeCaseCases.accept("a pill check names the hot subject and asks a pilled report against others", {
        task: "pill_check", topic_name: "River Flooding",
        subject_ids: [{ ...subject, role: "new_report" }, { ...subject, story_key: "b".repeat(64), role: "member" }],
      }),
      treeCaseCases.refuse("a pill check without its hot name", { task: "pill_check" }),
      treeCaseCases.accept("a row written before the topic name column", { version: "2026-12-27" }),
      treeCaseCases.accept("a fact check claims an answer about its reports", {
        task: "fact_check", subject_ids: [{ ...subject, role: "member" }], claim: "Who: Anita Desai",
      }),
      treeCaseCases.refuse("a fact check without its answer", {
        task: "fact_check", subject_ids: [{ ...subject, role: "member" }],
      }),
      treeCaseCases.refuse("an answer on another question", { claim: "Who: Anita Desai" }),
      treeCaseCases.accept("an unstamped row takes the current stamp", { version: undefined }),
      treeCaseCases.refuse("a real case with a known answer", { planted_expected: "YES" }),
      treeCaseCases.refuse("a planted case with published stories", {
        case_id: "planted-syndicated-copy", planted_expected: "YES",
      }),
      treeCaseCases.refuse("a name check without its topic name", {
        task: "name_coverage", subject_ids: [{ ...subject, role: "held_out" }],
      }),
      treeCaseCases.refuse("a topic name on another question", { topic_name: "River Flooding" }),
      treeCaseCases.accept("two linked story clusters", { task: "relation" }),
      treeCaseCases.refuse("a case that could not have been drawn", { sampling_probability: 0 }),
      treeCaseCases.refuse("an unknown task", { task: "same_topic" }),
      treeCaseCases.refuse("an unknown window", { window: "test" }),
      treeCaseCases.refuse("an unknown cell", { score: 0.9 }),
    ],
  },
  TopicTreeVerdictsRowContract: {
    fieldOrder: [
      "version", "date", "run_id", "case_id", "judge_model", "prompt_digest", "answer", "answer_swapped",
      "readings_agree", "decode_seconds",
    ],
    cases: [
      treeVerdictCases.accept("two readings that agree"),
      treeVerdictCases.accept("two readings that differ", { answer_swapped: "NO", readings_agree: false }),
      treeVerdictCases.accept("an unreadable reply", { answer: null, readings_agree: false, decode_seconds: null }),
      treeVerdictCases.accept("an unstamped row takes the current stamp", { version: undefined }),
      treeVerdictCases.refuse("an agreement the answers do not show", { answer_swapped: "NO" }),
      treeVerdictCases.refuse("two missing answers called agreement", { answer: null, answer_swapped: null }),
      treeVerdictCases.refuse("an empty answer", { answer: "", answer_swapped: "" }),
      treeVerdictCases.refuse("an unknown cell", { expected: "YES" }),
    ],
  },
  TreeSettingTrialsRowContract: {
    fieldOrder: [
      "version", "date", "run_id", "trial_id", "level", "setting", "setting_digest", "gain", "gain_low", "gain_high",
      "status", "reason",
    ],
    cases: [
      trialCases.accept("an adopted setting"),
      trialCases.accept("a trial waiting for verdicts", {
        status: "tried", gain: null, gain_low: null, gain_high: null,
      }),
      trialCases.accept("an unstamped row takes the current stamp", { version: undefined }),
      trialCases.refuse("a gain without its interval", { gain_low: null }),
      trialCases.refuse("an interval the wrong way round", { gain_low: 0.05 }),
      trialCases.refuse("an unknown status", { status: "kept" }),
      trialCases.refuse("an id that is not a uuid", { trial_id: "trial-1" }),
      trialCases.refuse("an unknown cell", { gain_p: 0.04 }),
    ],
  },
  ThinkleRunsRowContract: {
    fieldOrder: [
      "version", "date", "run_id", "status", "block_reason", "items_in_day", "items_set_aside", "items_eligible",
      "items_sent", "pick_by", "picks", "pick_reason", "written_item_id", "writes", "names_flagged", "is_satire",
      "punches_down", "hidden_adds", "funny", "bite", "clarity", "fit", "composite", "writer_model", "judge_model",
      "seconds_rank", "seconds_pick", "seconds_write", "seconds_judge", "stories", "items_screened", "seconds_screen",
    ],
    cases: [
      thinkleCases.accept("a passed run"),
      thinkleCases.accept("a passed run with no third line to judge", { hidden_adds: null }),
      thinkleCases.accept("a row from before screening reads its two cells as absent", {
        items_screened: undefined, seconds_screen: undefined,
      }),
      thinkleCases.refuse("more offers screened than were eligible", { items_screened: 501 }),
      thinkleCases.accept("an unstamped row takes the current stamp", { version: undefined }),
      thinkleCases.accept("a day with no story to write", {
        status: "no_story", items_set_aside: 700, items_eligible: 0, items_sent: 0, stories: [], pick_by: null,
        picks: [], pick_reason: null, written_item_id: null, writes: 0, is_satire: null, punches_down: null,
        hidden_adds: null, funny: null, bite: null, clarity: null, fit: null, composite: null, writer_model: null,
        judge_model: null, items_screened: null, seconds_screen: 0,
      }),
      thinkleCases.accept("a blocked run that says why", { status: "blocked", block_reason: "real_names" }),
      thinkleCases.refuse("a stopped run with no reason", { status: "blocked" }),
      thinkleCases.refuse("a passed run with no verdict", { is_satire: null }),
      thinkleCases.refuse("a written story that was not read", { written_item_id: "article-aaaaaaaaaaaaaaaa" }),
      thinkleCases.refuse("a pick that was not read", { picks: ["article-aaaaaaaaaaaaaaaa"] }),
      thinkleCases.refuse("stories that do not match the count read", { items_sent: 2 }),
      thinkleCases.refuse("an eligible count that loses a story", { items_eligible: 499 }),
      thinkleCases.refuse("the words, which no ledger holds", { words: "a line" }),
    ],
  },
  SummaryQualityRatingRowContract: {
    fieldOrder: [
      "version", "date", "run_id", "case_kind", "item_id", "digest_run_id", "length_bucket", "judge_model_id",
      "instrument_id", "consistency", "informativeness", "coherence", "fluency", "sentences_total",
      "sentences_unsupported", "key_facts_total", "key_facts_kept", "consistency_reason", "informativeness_reason",
      "coherence_reason", "fluency_reason", "missed_faults", "skip_reason",
    ],
    cases: [
      ratingCases.accept("a rated article"),
      ratingCases.refuse("a level above 2", { fluency: 3 }),
    ],
  },
};
