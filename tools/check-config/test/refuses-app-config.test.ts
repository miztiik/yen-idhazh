/** Which config/idhazh.json edits does the config check refuse? */
import { expect, test } from "bun:test";
import { appConfigCheck } from "../src/checks/check-app-config";
import { committed, expectRefused, put, refusalOf, type Json } from "./refuse-edited-config";

const set = (path: string, value: unknown) => (app: Json) => { put(app, path, value); };
const sets = (...edits: [string, unknown][]) => (app: Json) => { for (const [path, value] of edits) put(app, path, value); };
const each = (path: string, values: readonly unknown[]): [string, (app: Json) => void][] =>
  values.map((value) => [path.split(".").at(-1)!, set(path, value)]);
const narrowed = (app: Json) => sets(["console.window_presets", [7, 60]], ["console.default_window_days", 7])(app);

const refused: [knob: string, edit: (app: Json) => void][] = [
  ...each("models_file", [undefined, "../other.json", "/models/test.json", "models\\test.json"]),
  ["max_sentences_per_paragraph", sets(["summarize.min_sentences_per_paragraph", 4])],
  ...each("retention.pages_hard_cap_mb", [1025, 2048]),
  ["site_budget_mb", set("retention.site_budget_mb", 1024)],
  ...each("model_server.base_url", ["127.0.0.1:8080", "http://:8080", "http://a-box", "http://a-box:99999",
    "http://a-box:eighty", "http://a-box:8080/v1"]),
  ...each("ledger.engine_extension_repository",
    ["http://mirror.example", "https://mirror.example/", "https://mirror.example/x?y=1", "https://mirror.example/it's"]),
  ...each("ledger.live_base_url", ["http://live.example/telemetry", "https://", "https://live.example/telemetry/",
    "https://live.example/telemetry?x=1", "https://live.example/telemetry#frag", "https://live.example/it's",
    "https://live.example/\"bad\"", "https://live.example/with space", "https://live.example/with\ttab"]),
  ...each("ledger.archive_base_url", ["https://archive.example/", "http://archive.example"]),
  ...each("ledger.live_branch", ["", "main", "MAIN", "refs/heads/main", "refs/heads/MAIN", "@", "HEAD", "-live",
    "live telemetry", "live\ttelemetry", "live\ntelemetry", "live\u0000telemetry", "live..telemetry", "live@{0}", "/live",
    "live/", "live//telemetry", ".live", "live.", "live.lock", "live~1", "live^1", "live:bad", "live?bad", "live*bad",
    "live[0]", "live\\bad"]),
  ...each("ledger.live_max_tail_days", [0, -1, 32]),
  ...each("text_analysis.base_url", ["http://192.168.1.20:3020", "http://a-box:3020", "https://analysis.example:3020",
    "http://127.0.0.1", "http://127.0.0.1:3020/api", "127.0.0.1:3020"]),
  ["listens on", set("text_analysis.base_url", "http://127.0.0.1:3022")],
  ...each("text_analysis.language", ["EN", "en-US", "e", "english", ""]),
  ...each("text_analysis.max_response_bytes", [0, true]),
  ...each("evaluation.max_window_response_bytes", [0, true]),
  ["label_kinds", set("elements.label_kinds", { PERSON: "person" })],
  ["lets through", set("extract.truncation_cap_tokens", 100_000)],
  ["chunk_overlap_words", set("evaluation.chunk_overlap_words", 900)],
  ["band_medium_min", set("evaluation.band_medium_min", 0.9)],
  ["thinking_close", set("summarizer_reasoning", { mode: "on" })],
  ["budget_tokens", set("summarizer_reasoning", { mode: "on", budget_tokens: 100 })],
  ["summarizer_reasoning", set("summarizer_reasoning", null)],
  ["default_window_days", set("console.default_window_days", 21)],
  ["ascending and distinct", sets(["console.window_presets", [30, 7, 90]], ["console.default_window_days", 30])],
  ["ascending and distinct", sets(["console.window_presets", [7, 7, 30]], ["console.default_window_days", 30])],
  ["between min_window_days", sets(["console.window_presets", [3, 30]], ["console.default_window_days", 30],
    ["console.min_window_days", 7])],
  ["between min_window_days", sets(["console.window_presets", [30, 400]], ["console.default_window_days", 30])],
  ["chart_rule_days", set("console.chart_rule_days", 100)],
  ["completeness_grace_days", set("console.completeness_grace_days", 0)],
  ["machine_colour_floor_share", set("console.machine_colour_floor_share", 1)],
  ["processor_lost_pct_marked", sets(["console.processor_lost_pct_marked", 20], ["console.processor_lost_pct_named", 10])],
  ["model_disk_reads_marked", sets(["console.model_disk_reads_marked", 100], ["console.model_disk_reads_named", 1])],
  ["processor_lost_pct_marked", set("console.processor_lost_pct_marked", 0)],
  ["model_disk_reads_marked", set("console.model_disk_reads_marked", 0)],
  ...each("ui.offline_bytes_kept", [0, 1_999_999, 100_000_001]),
  ["leading_min", sets(["ui.leading_stories", 3], ["ui.leading_min", 4])],
  ["leading_per_desk", sets(["ui.leading_stories", 3], ["ui.leading_per_desk", 4])],
  ["lead_reach_weight", set("ui.lead_reach_weight", 0.5)],
  ...each("ui.lead_full_newsrooms", [1]),
  ["archive_window_days", narrowed],
  ...["published_window_days"].flatMap((knob) => each(`collect.${knob}`, [0, 89, 90])),
  ["published_window_days", sets(["collect.published_window_days", 120], ["collect.seen_window_days", 180])],
  ...each("observability.sample_rate", [0, -0.1, 1.1]),
  ...each("observability.host_fingerprint_placement_enabled", ["true", "false", 0, 1, null]),
  ...each("logging.waiting_heartbeat_seconds", [-1]),
  ["max_chart_points", set("visuals.max_chart_points", 2)],
  ["max_pie_parts", sets(["visuals.min_chart_points", 4], ["visuals.max_pie_parts", 3])],
  ["histogram_bins", set("visuals.histogram_bins", 9)],
  ["max_diagram_steps", set("visuals.min_diagram_steps", 7)],
  ["downgrade_floor_percentiles", set("visuals.downgrade_floor_percentiles", [50, 40])],
  ["downgrade_floor_percentiles", set("visuals.downgrade_floor_percentiles", [101])],
  ["enabled_kinds", set("visuals.enabled_kinds", ["none"])],
  ["enabled_types", set("visuals.enabled_types", ["bar", "bar"])],
  ["downgrade_enabled", sets(["visuals.downgrade_enabled", true], ["visuals.downgrade_floor_percentiles", []])],
  ...each("visuals.asset_base_url", ["http://cdn.example", "https://cdn.example/", "https://cdn.example?a"]),
  ["locale", set("visuals.number_format.locale", "english")],
  ["significant_digits", set("visuals.number_format.significant_digits", 22)],
  ["head_no_repeat", set("placement.head_no_repeat", 30)],
  ["is not a route", set("page_weight.ceilings_bytes", { "404": 2475 })],
  ["ceilings_bytes", set("page_weight.ceilings_bytes", { "/404": 0 })],
  ...["telemetry/", "/telemetry/", "telemetry\\2026-09.csv", "../telemetry/"].map((path): [string, (app: Json) => void] =>
    ["payload_ceilings_bytes", set("page_weight.payload_ceilings_bytes", { [path]: path === "telemetry/" ? 0 : 500_000 })]),
  ["model_digests must name config.json", (app) => { delete app.classification_encoding.model_digests["config.json"]; }],
  ["model_file and tokenizer_file", set("classification_encoding.tokenizer_file", "onnx/model_quantized.onnx")],
  ["ids must be unique", set("classification_encoding.comparison_groups.1.id", "verticals")],
  ["destinations must be unique", set("classification_encoding.comparison_groups.1.destination", "events")],
  ["text_fields", set("classification_encoding.comparison_groups.0.text_fields", ["definition", "definition"])],
  ["minimum_similarity", set("classification_encoding.comparison_groups.1.minimum_similarity", null)],
  ["ambiguity_margin", set("classification_encoding.comparison_groups.1.ambiguity_margin", 0.1)],
  ["allowed only for lenses", set("classification_encoding.comparison_groups.0.minimum_similarity_by_id", { ai: 0.3 })],
  // Retired spellings, each refused by the name it carries.
  ...Object.entries({
    "": "prune finetune council drift",
    run: "judge_shard_timeout_minutes settled_fold_after_days shard_size max_parallel safety_ceiling_per_day "
      + "safety_ceiling_per_run trial_state_dirname trial_case_dirname two_calls_per_item "
      + "visual_planner_budget_minutes route_budget_minutes",
    summarize: "asks_for_a_visual_plan target_max_words max_paragraphs",
    prompt_files: "generate_labels verify_story_event",
    evaluation: "corpus_compression_ceiling verbatim_reject_ceiling",
    collect: "watchlist_max_entities quarantine_after_failures vertical_feed_floors availability_rest_runs "
      + "feed_http_410_runs_before_retirement robots_denied_recheck_runs robots_unreachable_recheck_runs "
      + "max_per_source max_source_share_per_day tier_weights carriage_step watchlist_bonus recency_weight "
      + "recency_half_life_hours max_age_hours blocked_url_markers dedup_similarity_min dedup_enforce",
    observability: "host_telemetry_enabled keep_months hard_delete_after_months public_scores_keep_months "
      + "public_feed_health_keep_months runtime_counters_scrape visuals_full_grain_months "
      + "visual_aggregate_keep_months trace_window_days item_health_full_grain_months "
      + "item_health_aggregate_keep_months public_telemetry_keep_months public_run_timeline_keep_months "
      + "telemetry_publish feed_health_keep_months host_fingerprint_keep_months scores_full_grain_months "
      + "score_archive_keep_months",
    retention: "dry_run max_deletes_per_run trial_state_days",
    assemble: "group_identical_titles same_story same_story_window_hours duplicate_similarity_min",
    ui: "lead_rank_weight lead_shared_subject_weight lead_multi_outlet_weight lead_multi_outlet_cap "
      + "lead_also_covered_weight",
    console: "pan_days zoom_factor band_outlier_rows plot_min_fill_share panel_groups judged_panel_ids "
      + "precision_axis_multiple",
  }).flatMap(([block, names]) => names.split(" ")
    .map((name): [string, (app: Json) => void] => [name, set(block ? `${block}.${name}` : name, 1)])),
];

test("the committed config/idhazh.json passes", async () => {
  expect(await refusalOf(appConfigCheck, {})).toBe("");
});

test.each(refused)("config/idhazh.json is refused for %s", async (knob, edit) => {
  await expectRefused(appConfigCheck, "idhazh.json", edit, knob);
});

test.each([
  ...["live-telemetry", "telemetry/live", "ephemeral_v2"].map((value): [string, unknown] => ["ledger.live_branch", value]),
  ["ledger.engine_extension_repository", "https://mirror.example/duckdb"],
  ["ledger.live_base_url", "https://live.example/telemetry"],
  ...["http://10.0.0.5:9001/", "https://a-box:8443"].map((value): [string, unknown] => ["model_server.base_url", value]),
  ...[-1, 91, 120].map((value): [string, unknown] => ["collect.published_window_days", value]),
  ["console.model_disk_reads_marked", 1],
])("config/idhazh.json takes %s = %p", async (path, value) => {
  const app = committed("idhazh.json");
  put(app, path, value);
  expect(await refusalOf(appConfigCheck, { "idhazh.json": app })).toBe("");
});

test("an archive span the narrowed presets name is taken", async () => {
  const app = committed("idhazh.json");
  narrowed(app);
  put(app, "ui.archive_window_days", 60);
  expect(await refusalOf(appConfigCheck, { "idhazh.json": app })).toBe("");
});
