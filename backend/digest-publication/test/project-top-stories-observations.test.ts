/** Does native observation match the selected candidate and Python-owned ledger? */
import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { persistLedger, readLedgerParquet } from "@idhazh/ledger-file-writer";
import { DigestDaySchema } from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import { TopStoriesPolicySchema } from "../../../services/cluster-stories/src/declare-top-stories-client-contracts";
import { selectTopStories } from "../../../services/top-stories/src/select-top-stories";
import { serializeDigestDay } from "../src/serialize-digest-artifacts";
import { digestTopStoriesPolicy, projectTopStoriesObservations } from "../src/project-top-stories-observations";
import {
  InitialSelectedTopStoryRowSchema, HistoricalSelectedTopStoryRowSchema,
  SELECTED_TOP_STORY_ROW_VERSION, SELECTION_RUN_ROW_VERSION,
  SelectedTopStoryRowSchema, SelectionRunRowSchema,
} from "../src/top-stories-ledger-rows";

test("retains the Python config digest and zero-lead row in real Parquet", async () => {
  const config = JSON.parse(await readFile(resolve(import.meta.dir, "../../../config/idhazh.json"), "utf8"));
  const policy = TopStoriesPolicySchema.parse(Object.fromEntries(
    Object.keys(TopStoriesPolicySchema.shape)
      .filter(key => Object.hasOwn({ ...config.ui, ...config.placement }, key))
      .map(key => [key, { ...config.ui, ...config.placement }[key]]),
  ));
  const pythonDigest = execFileSync("python", ["-c", [
    "import json,sys",
    "from idhazh.contracts.base import canonical_json, derive_text_digest",
    "from idhazh.contracts.knobs.ui import UiConfig",
    "from idhazh.contracts.knobs.placement import PlacementConfig",
    "from idhazh.contracts.top_stories_selection import TopStoriesPolicyPayload",
    "config=json.load(sys.stdin)",
    "fields=set(TopStoriesPolicyPayload.model_fields)",
    "ui=UiConfig.model_validate(config['ui']).model_dump(mode='json',include=fields)",
    "placement=PlacementConfig.model_validate(config['placement']).model_dump(mode='json',include=fields)",
    "assert (ui.keys() | placement.keys()) == fields",
    "print(derive_text_digest(canonical_json(ui | placement)))",
  ].join(";")], { encoding: "utf8", input: JSON.stringify(config) }).trim();
  expect(digestTopStoriesPolicy(policy)).toBe(pythonDigest);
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
  const root = await mkdtemp(join(tmpdir(), "top-stories-ledger-"));
  try {
    const result = await persistLedger({
      ledger: "selection-runs", rowContract: { schema: SelectionRunRowSchema, schemaVersion: SELECTION_RUN_ROW_VERSION },
      outputRoot: root, writerContext: writer,
      registryEntry: { name: "selection-runs", family: "top-stories", grain: "raw-and-compact",
        lifecycle_status: "active", prefix: ["top-stories", "selection-runs"] },
      ledgerSettings: { format: "parquet", compression_raw: "snappy", compression_compact: "snappy" },
      period: { tier: "raw", covers: date }, rows: [projected.run!],
    });
    if (result.status !== "written") throw new Error("Expected a selection-run file");
    const file = join(root, ...result.files[0]!.path.split("/"));
    const pythonResult = execFileSync("python", ["-c", [
      "import json,sys",
      "from pathlib import Path",
      "from idhazh.contracts.selection_run_row import SelectionRunRow",
      "from idhazh.ledger.persist import load",
      "rows=load([Path(sys.argv[1])],model=SelectionRunRow)",
      "print(json.dumps([row.model_dump(mode='json') for row in rows]))",
    ].join(";"), file], { encoding: "utf8" });
    expect(JSON.parse(pythonResult)).toEqual([projected.run]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 180_000);

test("records an actual selected lead and reads both earlier selected-row layouts", async () => {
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
    leads: result.leads.map(({ item_id, reason }) => ({ item_id, reason })),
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
    const historical = { ...projected.selected[0]!, version: "2026-12-05", desk: "world" };
    const { rank_term: _rank, age_hours: _age, primary_subject_id: _subject, ...initialFields } = historical;
    const initial = InitialSelectedTopStoryRowSchema.parse(initialFields);
    for (const [schemaVersion, schema, row, stamp] of [
      [SELECTED_TOP_STORY_ROW_VERSION, SelectedTopStoryRowSchema, projected.selected[0]!, 1_798_000_001_000],
      ["2026-12-05", HistoricalSelectedTopStoryRowSchema, historical, 1_798_000_002_000],
      ["2026-12-05", InitialSelectedTopStoryRowSchema, initial, 1_798_000_003_000],
    ] as const) {
      const written = await persistLedger<object>({
        ledger: "selected-top-stories", rowContract: { schema, schemaVersion },
        outputRoot: root, writerContext: writer, writtenAtMs: stamp,
        registryEntry: registration, ledgerSettings: settings, period: { tier: "raw", covers: date },
        rows: [row],
      });
      if (written.status !== "written") throw new Error("Expected a selected lead file");
      const file = join(root, ...written.files[0]!.path.split("/"));
      const read = await readLedgerParquet<object>(file, "selected-top-stories", [
        { schema: SelectedTopStoryRowSchema, schemaVersion: SELECTED_TOP_STORY_ROW_VERSION },
        { schema: HistoricalSelectedTopStoryRowSchema, schemaVersion: "2026-12-05" },
        { schema: InitialSelectedTopStoryRowSchema, schemaVersion: "2026-12-05" },
      ]);
      expect(read.rows[0]!.row).toMatchObject({ item_id: "world-01" });
      const parsed = execFileSync("python", ["-c", [
        "import sys",
        "from pathlib import Path",
        "from idhazh.contracts.selected_top_story_row import SelectedTopStoryRow",
        "from idhazh.ledger.persist import load",
        "print(load([Path(sys.argv[1])],model=SelectedTopStoryRow)[0].item_id)",
      ].join(";"), file], { encoding: "utf8" }).trim();
      expect(parsed).toBe("world-01");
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
