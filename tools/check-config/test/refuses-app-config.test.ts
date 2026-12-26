/** Does the config check refuse every config/idhazh.json edit the Python loader and tests refuse? */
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
  ...each("ledger.native_ledger_timeout_seconds", [0]),
  ...each("text_analysis.base_url", ["http://192.168.1.20:3020", "http://a-box:3020", "https://analysis.example:3020",
    "http://127.0.0.1", "http://127.0.0.1:3020/api", "127.0.0.1:3020"]),
  ["listens on", set("text_analysis.base_url", "http://127.0.0.1:3021")],
  ...each("text_analysis.language", ["EN", "en-US", "e", "english", ""]),
  ...each("text_analysis.max_response_bytes", [0, true]),
  ...each("evaluation.max_window_response_bytes", [0, true]),
  ["label_kinds", set("elements.label_kinds", { PERSON: "person" })],
  ["lets through", set("extract.truncation_cap_tokens", 100_000)],
  ["chunk_overlap_words", set("evaluation.chunk_overlap_words", 900)],
  ["band_medium_min", set("evaluation.band_medium_min", 0.9)],
  ["label_draw_per_decile", set("evaluation.label_draw_per_decile", 7)],
  ["label_min_run_days", set("evaluation.label_min_run_days", 9)],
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
  // Retired spellings, each refused by the name it carries.
  ...["run.judge_shard_timeout_minutes", "run.settled_fold_after_days", "run.shard_size", "run.max_parallel",
    "run.safety_ceiling_per_day", "run.safety_ceiling_per_run", "run.trial_state_dirname", "run.two_calls_per_item",
    "run.visual_planner_budget_minutes", "run.route_budget_minutes", "summarize.asks_for_a_visual_plan",
    "summarize.target_max_words", "summarize.max_paragraphs", "prompt_files.generate_labels",
    "prompt_files.verify_story_event", "evaluation.corpus_compression_ceiling", "evaluation.verbatim_reject_ceiling",
    "collect.watchlist_max_entities", "collect.quarantine_after_failures", "collect.tier_weights",
    "collect.vertical_feed_floors", "collect.max_per_source", "observability.host_telemetry_enabled",
    "observability.trace_window_days", "observability.feed_health_keep_months", "observability.scores_full_grain_months",
    "retention.dry_run", "retention.max_deletes_per_run", "retention.trial_state_days", "assemble.group_identical_titles",
    "assemble.same_story", "assemble.same_story_window_hours", "assemble.duplicate_similarity_min", "prune", "finetune"]
    .map((path): [string, (app: Json) => void] => [path.split(".").at(-1)!, set(path, 1)]),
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
