/** Does native observation match the selected candidate and its stored ledger rows? */
import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  HistoricalSelectedTopStoryRowSchema, InitialSelectedTopStoryRowSchema,
  SELECTED_TOP_STORY_ROW_VERSION, SELECTION_RUN_ROW_VERSION,
  SelectedTopStoryRowReadContracts, SelectedTopStoryRowSchema, SelectionRunRowSchema,
  WeightedSumSelectedTopStoryRowSchema,
} from "@idhazh/common-contracts";
import { persistLedger, readLedgerParquet } from "@idhazh/ledger-file-writer";
import { DigestDaySchema } from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import { TopStoriesPolicySchema } from "../../../services/cluster-stories/src/declare-top-stories-client-contracts";
import { selectTopStories } from "../../../services/top-stories/src/select-top-stories";
import { serializeDigestDay } from "../src/serialize-digest-artifacts";
import { digestTopStoriesPolicy, projectTopStoriesObservations } from "../src/project-top-stories-observations";

test("keeps the stored policy digest rule and a zero-lead row in real Parquet", async () => {
  // Stored rows carry this digest, so its bytes may not move: sorted keys, two-space indent,
  // a float spelled with its point (1.0) and one trailing newline.
  expect(digestTopStoriesPolicy({
    leading_stories: 6, leading_per_desk: 2, leading_min: 3, lead_cluster_floor: 3, lead_max_yesterday: 1,
    lead_reach_weight: 0.35, lead_today_weight: 0.25, lead_freshness_weight: 0.15,
    lead_article_weight: 0.25, lead_watched_weight: 0, lead_full_newsrooms: 20,
    lead_multi_outlet_floor: 3, lead_cluster_min_summary_words: 10, freshness_offset_hours: 6,
    freshness_scale_hours: 24, freshness_decay_at_scale: 0.5,
  })).toBe("4f201886bcb3636d6c686a02bab56bc629da77488bb497000008e53b7117e8c6");
  const config = JSON.parse(await readFile(resolve(import.meta.dir, "../../../config/idhazh.json"), "utf8"));
  const policy = TopStoriesPolicySchema.parse(Object.fromEntries(
    Object.keys(TopStoriesPolicySchema.shape)
      .filter(key => Object.hasOwn({ ...config.ui, ...config.placement }, key))
      .map(key => [key, { ...config.ui, ...config.placement }[key]]),
  ));
  const date = "2026-12-18";
  const at = `${date}T12:00:00Z`;
  const runId = `${date}-17`;
  const writer = {
    run_id: runId, attempt: 1, job: "assemble", shard: 0,
    producer: "services.digest_publisher", git_sha: "a".repeat(40),
    pipeline_name: "digest", task_name: "assemble",
  };
  const day = DigestDaySchema.parse({
    date, generated_at: at, partial: false, items_planned: 0, items_failed: 0,
    runs: [{ n: 1, at, completed_at: at, run_id: runId, items_added: 0 }],
    items: [], leads: [],
  });
  const selection = selectTopStories({
    date, now: at, items: [], story_clusters: [], watchlist: [], desk_names: {}, policy,
  });
  const projected = projectTopStoriesObservations({
    digestJson: serializeDigestDay(day), selection, policy, writer,
  });
  expect(projected.selected).toEqual([]);
  expect(projected.run?.selected_count).toBe(0);
  const recordedRun = projected.run;
  if (recordedRun === null) throw new Error("Expected a selection-run row");
  const root = await mkdtemp(join(tmpdir(), "top-stories-ledger-"));
  try {
    const result = await persistLedger({
      ledger: "selection-runs", rowContract: { schema: SelectionRunRowSchema, schemaVersion: SELECTION_RUN_ROW_VERSION },
      outputRoot: root, writerContext: writer,
      registryEntry: { name: "selection-runs", family: "top-stories", grain: "raw-and-compact",
        lifecycle_status: "active", prefix: ["top-stories", "selection-runs"] },
      ledgerSettings: { format: "parquet", compression_raw: "snappy", compression_compact: "snappy" },
      period: { tier: "raw", covers: date }, rows: [recordedRun],
    });
    if (result.status !== "written") throw new Error("Expected a selection-run file");
    const file = join(root, ...result.files[0]!.path.split("/"));
    const stored = await readLedgerParquet(file, "selection-runs", {
      schema: SelectionRunRowSchema, schemaVersion: SELECTION_RUN_ROW_VERSION,
    });
    expect(stored.rows.map(({ row }) => row)).toEqual([recordedRun]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 180_000);

test("records an actual selected lead and reads every earlier selected-row layout", async () => {
  const date = "2026-12-18";
  const at = `${date}T12:00:00Z`;
  const runId = `${date}-17`;
  const writer = {
    run_id: runId, attempt: 1, job: "assemble", shard: 0,
    producer: "services.digest_publisher", git_sha: "a".repeat(40),
    pipeline_name: "digest", task_name: "assemble",
  };
  const policy = TopStoriesPolicySchema.parse({ leading_min: 1 });
  const result = selectTopStories({
    date, now: at, policy, story_clusters: [], desk_names: { world: "World" },
    watchlist: [{ id: "grid", display_name: "Grid", terms: ["Grid"] }],
    items: [{
      item_id: "world-01", section_id: "world", title: "Grid agreement announced",
      summary_has_readable_text: true, source_id: "news-1", source_name: "News",
      published_at: at, time_source: "feed", band: "high", truncated: false,
      rank_score: 0.6, carried_by: null, same_story_as: null,
    }],
  });
  expect(result.leads).toHaveLength(1);
  const day = DigestDaySchema.parse({
    date, generated_at: at, partial: false, items_planned: 1, items_failed: 0,
    runs: [{ n: 1, at, completed_at: at, run_id: runId, items_added: 1 }],
    items: [{
      item_id: "world-01", title: "Grid agreement announced", source_url: "https://example.test/news",
      source_id: "news-1", source_name: "News", summary: "A report about the agreement.",
      section_id: "world", tags: [], band: "high", introduced_by_run: 1,
    }],
    leads: result.leads.map(({ item_id, reason, reason_kind, reason_subject }) =>
      ({ item_id, reason, reason_kind, reason_subject })),
  });
  const projected = projectTopStoriesObservations({
    digestJson: serializeDigestDay(day), selection: result, policy, writer,
  });
  expect(projected.selected).toHaveLength(1);
  expect(projected.selected[0]?.desk).toBeNull();
  const root = await mkdtemp(join(tmpdir(), "top-story-rows-"));
  try {
    const registration = { name: "selected-top-stories", family: "top-stories",
      grain: "raw-and-compact" as const, lifecycle_status: "active" as const,
      prefix: ["top-stories", "selected-top-stories"] };
    const settings = { format: "parquet" as const, compression_raw: "snappy" as const,
      compression_compact: "snappy" as const };
    const {
      reach_term: _reach, today_term: _today, freshness_term: _freshness, article_term: _article,
      watched_term: _watched, newsrooms_today: _newsrooms, story_newsrooms: _story, ...shared
    } = projected.selected[0]!;
    const weightedSum = { ...shared, version: "2026-12-08", rank_term: 0.6, shared_subject_term: 0, multi_outlet_term: 0 };
    const historical = { ...weightedSum, version: "2026-12-05", desk: "world" };
    const { rank_term: _rank, age_hours: _age, primary_subject_id: _subject, ...initialFields } = historical;
    const initial = InitialSelectedTopStoryRowSchema.parse(initialFields);
    for (const [schemaVersion, schema, row, stamp] of [
      [SELECTED_TOP_STORY_ROW_VERSION, SelectedTopStoryRowSchema, projected.selected[0]!, 1_798_000_001_000],
      ["2026-12-08", WeightedSumSelectedTopStoryRowSchema, weightedSum, 1_798_000_002_000],
      ["2026-12-05", HistoricalSelectedTopStoryRowSchema, historical, 1_798_000_003_000],
      ["2026-12-05", InitialSelectedTopStoryRowSchema, initial, 1_798_000_004_000],
    ] as const) {
      const written = await persistLedger<object>({
        ledger: "selected-top-stories", rowContract: { schema, schemaVersion },
        outputRoot: root, writerContext: writer, writtenAtMs: stamp,
        registryEntry: registration, ledgerSettings: settings, period: { tier: "raw", covers: date },
        rows: [row],
      });
      if (written.status !== "written") throw new Error("Expected a selected lead file");
      const file = join(root, ...written.files[0]!.path.split("/"));
      const read = await readLedgerParquet<object>(file, "selected-top-stories", SelectedTopStoryRowReadContracts);
      expect(read.rows[0]!.row).toMatchObject({ item_id: "world-01" });
    }
    const legacy = DigestDaySchema.parse({
      ...day, verticals: [{ id: "world", display_name: "World", count: 1 }],
      items: day.items.map(({ section_id: _section, tags: _tags, ...item }) => ({ ...item, vertical: "world" })),
    });
    const fallback = projectTopStoriesObservations({
      digestJson: serializeDigestDay(legacy), selection: null, policy, writer,
    });
    expect(fallback.selected).toEqual([]);
    expect(fallback.run?.selection_mode).toBe("fallback-legacy");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 180_000);
