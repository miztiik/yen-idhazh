/** Does the vector store keep revisions, search, retention, retirement and its snapshot files as declared? */
import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { STATE_CONTRACT_VERSION } from "@idhazh/persist-state/contracts";
import { writeSnapshotDraft } from "@idhazh/persist-state/directory";
import type { ApiApplication } from "@idhazh/serve-pipeline-apis/app";
import { createVectorApp } from "../src/create-vector-app";
import type { VectorEvent } from "../src/create-vector-event";
import {
  CHECKPOINT_VECTOR_STORE_PATH, DELETE_VECTOR_ROWS_PATH, GET_VECTOR_HEALTH_PATH, GET_VECTOR_SCHEMA_PATH,
  OPEN_VECTOR_STORE_PATH, READ_VECTOR_ROWS_PATH, RETIRE_VECTOR_ROWS_PATH, SEARCH_VECTOR_ROWS_PATH,
  UPSERT_VECTOR_ROWS_PATH,
} from "../src/declare-api-paths";
import {
  CheckpointVectorStoreResultSchema, OpenVectorStoreResultSchema, ReadVectorRowsResultSchema,
  SearchVectorRowsResultSchema, UpsertVectorRowsResultSchema, VECTOR_CONTRACT_VERSION, VectorReadySchema,
  type EncoderRecipe,
} from "../src/declare-vector-contracts";
import { loadVectorConfig, type VectorConfig } from "../src/load-vector-config";
import { isoWeekOf, keptWeeks } from "../src/name-table-partition";

const repository = resolve(import.meta.dir, "../../..");
// Scratch stays in the checkout's ignored run folder.
const scratch = join(repository, "backend/var/store-vectors-test");
const version = VECTOR_CONTRACT_VERSION;
const RECIPE: EncoderRecipe = {
  preset: "config/text-encoder/presets/example.json", event_prefix: "event: ", topic_prefix: "topic: ",
  dimensions: 4, precision: "float32",
};
// Thursday of ISO week 2026-W52; five kept weeks reach back to 2026-W48.
const THURSDAY = new Date("2026-12-24T12:00:00Z");

let config: VectorConfig;
let root: string;
let clock: Date;
const apps: ApiApplication[] = [];
beforeAll(async () => {
  config = await loadVectorConfig(repository);
});
beforeEach(async () => {
  root = join(scratch, randomUUID());
  clock = THURSDAY;
  await mkdir(join(root, "snapshot"), { recursive: true });
});
afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
  await rm(root, { recursive: true, force: true });
});

const axis = (index: number) => [0, 1, 2, 3].map(position => position === index ? 1 : 0);
const story = (id: string, text: string, meaning: number[], observed_at = "2026-12-23T08:00:00Z", facts: unknown = null) =>
  ({ story_id: id, text, meaning, facts, observed_at });
const event = (id: string, founder: number[], recent: number[][] = [founder]) => ({
  event_id: id, topic: founder, founder, recent, sum: founder, count: recent.length, signature: `${id} signature`,
});
const cluster = (id: string, eventId: string, meaning: number[]) =>
  ({ story_cluster_id: id, event_id: eventId, meaning, first_seen_at: "2026-12-20T00:00:00Z" });
const anchor = (id: string, founder: number[]) =>
  ({ event_id: id, founder, recent_centroid: founder, retired_at: "2026-12-24T00:00:00Z" });
const signature = (id: string, text: string) => ({
  event_id: id, cold_month: "2026-11", founder_story_id: `${id}-founder`, founder_day: "2026-11-02", text,
});

function serve(settings: Partial<VectorConfig> = {}) {
  const events: VectorEvent[] = [];
  const app = createVectorApp({
    config: { ...config, ...settings }, root, now: () => clock,
    writeEvent: written => {
      events.push(written);
    },
  });
  const send = (path: string, init?: RequestInit) => app.fetch(new Request(`http://127.0.0.1${path}`, init));
  const post = async (path: string, body: Record<string, unknown> = {}) => {
    const response = await send(path, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ version, ...body }),
    });
    return { status: response.status, body: await response.json() as Record<string, unknown> };
  };
  const answer = async (path: string, body: Record<string, unknown> = {}) => {
    const reply = await post(path, body);
    expect(reply).toMatchObject({ status: 200 });
    return reply.body;
  };
  const open = async (recipe: EncoderRecipe = RECIPE) =>
    OpenVectorStoreResultSchema.parse(await answer(OPEN_VECTOR_STORE_PATH, { directory: "snapshot", recipe }));
  const upsert = async (table: string, rows: object[], extra: Record<string, unknown> = {}) =>
    UpsertVectorRowsResultSchema.parse(await answer(UPSERT_VECTOR_ROWS_PATH, { table, rows, ...extra }));
  const search = async (table: string, query: Record<string, unknown>) =>
    SearchVectorRowsResultSchema.parse(await answer(SEARCH_VECTOR_ROWS_PATH, { table, limit: 10, ...query })).hits;
  const read = async (table: string, ids: string[], month: string | null = null) =>
    ReadVectorRowsResultSchema.parse(await answer(READ_VECTOR_ROWS_PATH, { table, ids, month }));
  const checkpoint = async () =>
    CheckpointVectorStoreResultSchema.parse(await answer(CHECKPOINT_VECTOR_STORE_PATH));
  apps.push(app);
  return { events, send, post, answer, open, upsert, search, read, checkpoint };
}

const snapshotFile = (name: string) => join(root, "snapshot", name);
const fileBytes = (name: string) => Bun.file(snapshotFile(name)).bytes();
const ids = (hits: { id: string }[]) => hits.map(hit => hit.id);

describe("revisions", () => {
  test("a changed text is refused unless the request names the revision it replaces", async () => {
    const service = serve();
    await service.open();
    const first = (await service.upsert("stories", [story("s1", "Flood in Kerala", axis(0))])).written[0]!;
    const changed = story("s1", "Flood toll in Kerala rises", axis(1));

    expect((await service.upsert("stories", [changed])).refused).toEqual(
      [{ id: "s1", code: "REVISION_NOT_REPLACED", revision: first.revision }]);
    expect((await service.upsert("stories", [changed], { replaces: { s1: "0".repeat(64) } })).refused).toHaveLength(1);
    const next = (await service.upsert("stories", [changed], { replaces: { s1: first.revision } })).written[0]!;

    expect(next.revision).not.toBe(first.revision);
    expect((await service.read("stories", ["s1"])).rows).toMatchObject([
      { text: "Flood toll in Kerala rises", revision: next.revision, meaning: axis(1) },
    ]);
    // The same representation again is a replay, with or without a predecessor.
    expect((await service.upsert("stories", [changed])).written).toEqual([next]);
  });

  test("another recipe gives the same text another revision and never mixes the old vectors in", async () => {
    const service = serve();
    await service.open();
    const text = story("s1", "Flood in Kerala", axis(0));
    const old = (await service.upsert("stories", [text])).written[0]!;
    await service.checkpoint();

    const other = { ...RECIPE, event_prefix: "news: " };
    expect(await service.open(other)).toMatchObject({ tables: [], stale: ["stories-2026-W52"] });
    expect(await service.search("stories", { text: "Kerala" })).toEqual([]);
    const next = (await service.upsert("stories", [text])).written[0]!;
    expect(next.revision).not.toBe(old.revision);
    expect((await service.checkpoint()).files).toEqual(
      [{ file: "stories-2026-W52.tar", table: "stories-2026-W52", rows: 1 }]);
    expect(await service.open(other)).toMatchObject({ tables: [{ table: "stories-2026-W52", rows: 1 }], stale: [] });
    expect(service.events.filter(written => written.type === "vector_table_stale")).toHaveLength(1);
  });
});

describe("search", () => {
  test("a hybrid search returns both a words-only match and a meaning-only match", async () => {
    const service = serve();
    await service.open();
    await service.upsert("stories", [
      story("words", "Reserve Bank holds the repo rate", axis(3)),
      story("meaning", "Central lender keeps borrowing costs unchanged", axis(0)),
      story("noise-a", "Cricket team wins the series", axis(1)),
      story("noise-b", "Monsoon arrives early this year", axis(2)),
    ]);

    const hits = await service.search("stories", { column: "meaning", vector: axis(0), text: "repo rate", limit: 2 });

    const found = new Map(hits.map(hit => [hit.id, hit.scores]));
    expect([...found.keys()].sort()).toEqual(["meaning", "words"]);
    expect(found.get("meaning")).toEqual({ fused: expect.any(Number), distance: 0, text: null });
    expect(found.get("words")!.text).toBeGreaterThan(0);
  });

  test("a new row is found before any index holds it", async () => {
    const service = serve();
    await service.open();
    await service.upsert("stories", [story("old", "Rupee slides against the dollar", axis(0))]);
    await service.checkpoint();
    await service.open();

    await service.upsert("stories", [story("new", "Chennai metro line opens", axis(1))]);

    expect(ids(await service.search("stories", { text: "metro" }))).toEqual(["new"]);
    expect(ids(await service.search("stories", { column: "meaning", vector: axis(1), limit: 1 }))).toEqual(["new"]);
  });

  test("across two weeks a weak match never outranks a strong one", async () => {
    const service = serve();
    await service.open();
    // A full older week, where "Kerala" is rare, and a thin new week, where every row has the words.
    const older = Array.from({ length: 40 }, (_, index) =>
      story(`filler-${index}`, `Budget session report number ${index}`, axis(2), "2026-12-16T00:00:00Z"));
    await service.upsert("stories", [...older,
      story("weak", "Film festival opens in Kerala", [0, 1, 0, 1], "2026-12-16T00:00:00Z"),
      story("strong", "Kerala flood relief", [1, 0.1, 0, 0]),
      story("other", "Kerala flood warning", axis(3)),
    ]);

    expect(ids(await service.search("stories", { text: "Kerala flood" }))).toEqual(["other", "strong", "weak"]);
    expect(ids(await service.search("stories", { column: "meaning", vector: axis(0), limit: 1 }))).toEqual(["strong"]);
    const hybrid = await service.search("stories", { column: "meaning", vector: axis(0), text: "Kerala flood relief" });
    expect(hybrid[0]!.id).toBe("strong");
    expect(ids(hybrid).indexOf("weak")).toBeGreaterThan(ids(hybrid).indexOf("other"));
  });

  test("a signature is found by its entities and is searched by words only", async () => {
    const service = serve();
    await service.open();
    await service.upsert("signatures", [
      signature("e1", "Reserve Bank of India; repo rate; Mumbai"),
      signature("e2", "Indian Space Research Organisation; PSLV; Sriharikota"),
    ]);

    expect(ids(await service.search("signatures", { text: "PSLV launch at Sriharikota" }))).toEqual(["e2"]);
    expect((await service.read("signatures", ["e2"])).rows).toMatchObject(
      [{ cold_month: "2026-11", founder_story_id: "e2-founder", founder_day: "2026-11-02" }]);
    expect(await service.post(SEARCH_VECTOR_ROWS_PATH, { table: "signatures", column: "text", vector: axis(0), limit: 1 }))
      .toMatchObject({ status: 400, body: { code: "VECTOR_INVALID_REQUEST" } });
  });

  test("filters narrow both channels, and an event is found by any of its recent vectors", async () => {
    const service = serve();
    await service.open();
    await service.upsert("stories", [
      story("query", "Kerala flood relief", axis(0)),
      story("yesterday", "Kerala flood relief continues", axis(0), "2026-12-23T00:00:00Z"),
      story("last-week", "Kerala flood warning", axis(0), "2026-12-16T00:00:00Z"),
    ]);
    const filter = [{ column: "story_id", op: "not_in", values: ["query"] },
      { column: "observed_at", op: "at_least", values: ["2026-12-20T00:00:00Z"] }];
    expect(ids(await service.search("stories", { column: "meaning", vector: axis(0), text: "flood", filter })))
      .toEqual(["yesterday"]);

    await service.upsert("events", [event("e1", axis(0), [axis(1), axis(2)]), event("e2", axis(3))]);
    const hits = await service.search("events", { column: "recent", vector: axis(2), limit: 1 });
    expect(hits).toMatchObject([{ id: "e1", scores: { distance: 0 } }]);
  });

  test("an index is built once a table passes the threshold", async () => {
    const service = serve({ ann_index_above_rows: 1 });
    await service.open();
    await service.upsert("events", [event("e1", axis(0)), event("e2", axis(1))]);
    expect(ids(await service.search("events", { column: "founder", vector: axis(1), limit: 1 }))).toEqual(["e2"]);
  });
});

describe("snapshot files", () => {
  test("every column survives a checkpoint and a reopen", async () => {
    const service = serve();
    await service.open();
    const facts = { entities: [{ text: "Kerala", label: "GPE" }], negated: false };
    const events = event("e1", axis(0), [axis(1), axis(2)]);
    await service.upsert("stories", [story("s1", "Flood in Kerala", axis(0), "2026-12-23T08:30:00.250Z", facts)]);
    await service.upsert("events", [events]);
    await service.upsert("clusters", [cluster("c1", "e1", axis(3))]);
    const written = await service.checkpoint();
    expect(written.files).toEqual([
      { file: "stories-2026-W52.tar", table: "stories-2026-W52", rows: 1 },
      { file: "events.tar", table: "events", rows: 1 },
      { file: "clusters.tar", table: "clusters", rows: 1 },
    ]);

    expect((await service.open()).tables).toHaveLength(3);
    expect((await service.read("stories", ["s1"])).rows).toMatchObject(
      [{ facts, observed_at: "2026-12-23T08:30:00.250Z", meaning: axis(0) }]);
    expect((await service.read("events", ["e1", "none"]))).toEqual(
      { version, rows: [events], missing: ["none"], stale: [] });

    // Merged rows save under the same columns, so the next open accepts them.
    await service.upsert("events", [{ ...events, count: 3 }, event("e2", axis(3), [])]);
    await service.checkpoint();
    await service.open();
    expect((await service.read("events", ["e1", "e2"])).rows).toMatchObject([{ count: 3 }, { recent: [] }]);
  });

  test("dropping a week removes only its rows, and unchanged weeks keep their files", async () => {
    const service = serve();
    await service.open();
    await service.upsert("stories", [
      story("old", "Story from five weeks ago", axis(0), "2026-11-25T00:00:00Z"),
      story("middle", "Story from four weeks ago", axis(1), "2026-12-01T00:00:00Z"),
      story("fresh", "Story from this week", axis(2)),
    ]);
    await service.checkpoint();
    const middle = await fileBytes("stories-2026-W49.tar");

    clock = new Date("2026-12-30T12:00:00Z");
    expect(await service.checkpoint()).toEqual({
      version, removed: ["stories-2026-W48.tar"],
      files: [
        { file: "stories-2026-W49.tar", table: "stories-2026-W49", rows: 1 },
        { file: "stories-2026-W52.tar", table: "stories-2026-W52", rows: 1 },
      ],
    });
    expect(await fileBytes("stories-2026-W49.tar")).toEqual(middle);
    await service.open();
    expect((await service.read("stories", ["old", "middle", "fresh"])).missing).toEqual(["old"]);
    expect((await service.upsert("stories", [story("late", "Too old to keep", axis(0), "2026-11-25T00:00:00Z")])).refused)
      .toEqual([{ id: "late", code: "OUTSIDE_KEPT_WEEKS", revision: null }]);
    // A week that left the window before this open is not loaded, and its file still goes.
    clock = new Date("2027-01-06T12:00:00Z");
    await service.open();
    expect(await service.checkpoint()).toEqual({
      version, removed: ["stories-2026-W49.tar"], files: [{ file: "stories-2026-W52.tar", table: "stories-2026-W52", rows: 1 }],
    });
  });

  test("retiring moves rows into the named month, which loads when it is named", async () => {
    const service = serve();
    await service.open();
    await service.upsert("events", [event("e1", axis(0)), event("e2", axis(1))]);
    await service.upsert("clusters", [cluster("c1", "e1", axis(0)), cluster("c2", "e2", axis(1))]);

    expect(await service.answer(RETIRE_VECTOR_ROWS_PATH, { month: "2026-12", anchors: [anchor("e1", axis(0))] }))
      .toEqual({ version, retired: 1, removed: [{ table: "events", rows: 1 }, { table: "clusters", rows: 1 }], stale: [] });
    expect((await service.read("events", ["e1", "e2"])).missing).toEqual(["e1"]);
    expect((await service.read("clusters", ["c1", "c2"])).missing).toEqual(["c1"]);
    expect((await service.checkpoint()).files).toContainEqual(
      { file: "cold-2026-12.tar", table: "anchors-2026-12", rows: 1 });

    expect((await service.open()).tables.map(table => table.table)).toEqual(["events", "clusters"]);
    expect((await service.read("anchors", ["e1"], "2026-12")).rows)
      .toEqual([{ ...anchor("e1", axis(0)), retired_at: "2026-12-24T00:00:00.000Z" }]);
    expect(ids(await service.search("anchors", { month: "2026-12", column: "founder", vector: axis(0) }))).toEqual(["e1"]);
    expect((await service.read("anchors", ["e1"], "2026-11")).missing).toEqual(["e1"]);
  });

  test("a month whose file arrives after the retire keeps both sets of rows", async () => {
    const service = serve();
    await service.open();
    await service.answer(RETIRE_VECTOR_ROWS_PATH, { month: "2026-10", anchors: [anchor("earlier", axis(1))] });
    await service.checkpoint();
    await mkdir(join(root, "release"));
    await copyFile(snapshotFile("cold-2026-10.tar"), join(root, "release/cold-2026-10.tar"));
    await rm(snapshotFile("cold-2026-10.tar"));

    await service.open();
    await service.answer(RETIRE_VECTOR_ROWS_PATH, { month: "2026-10", anchors: [anchor("later", axis(2))] });
    await copyFile(join(root, "release/cold-2026-10.tar"), snapshotFile("cold-2026-10.tar"));

    expect((await service.checkpoint()).files).toEqual([{ file: "cold-2026-10.tar", table: "anchors-2026-10", rows: 2 }]);
  });

  test("a month of another recipe is reported stale and never deleted or overwritten", async () => {
    const service = serve();
    await service.open();
    await service.answer(RETIRE_VECTOR_ROWS_PATH, { month: "2026-11", anchors: [anchor("e1", axis(0))] });
    await service.checkpoint();
    const saved = await fileBytes("cold-2026-11.tar");

    await service.open({ ...RECIPE, event_prefix: "news: " });
    const stale = ["anchors-2026-11"];
    expect(await service.read("anchors", ["e1"], "2026-11")).toMatchObject({ rows: [], missing: ["e1"] });
    expect(await service.checkpoint()).toEqual({ version, removed: [], files: [] });
    expect(await fileBytes("cold-2026-11.tar")).toEqual(saved);

    await service.upsert("events", [event("e2", axis(1))]);
    expect(await service.answer(RETIRE_VECTOR_ROWS_PATH, { month: "2026-11", anchors: [anchor("e2", axis(1))] }))
      .toEqual({ version, retired: 0, removed: [], stale });
    expect((await service.upsert("anchors", [anchor("e2", axis(1))], { month: "2026-11" })).refused)
      .toEqual([{ id: "e2", code: "STALE_MONTH", revision: null }]);
    expect(await service.checkpoint())
      .toEqual({ version, removed: [], files: [{ file: "events.tar", table: "events", rows: 1 }] });
    expect(await fileBytes("cold-2026-11.tar")).toEqual(saved);
    expect(await service.read("anchors", ["e1"], "2026-11")).toMatchObject({ stale });
    expect(await service.answer(SEARCH_VECTOR_ROWS_PATH,
      { table: "anchors", month: "2026-11", column: "founder", vector: axis(0), limit: 1 })).toMatchObject({ hits: [], stale });
    expect(await service.answer(DELETE_VECTOR_ROWS_PATH, { table: "anchors", month: "2026-11", ids: ["e1"] }))
      .toEqual({ version, deleted: 0, stale });

    expect(await service.answer(RETIRE_VECTOR_ROWS_PATH,
      { month: "2026-11", anchors: [anchor("e2", axis(1))], replace_stale: true })).toMatchObject({ retired: 1, stale: [] });
    expect((await service.checkpoint()).files).toContainEqual({ file: "cold-2026-11.tar", table: "anchors-2026-11", rows: 1 });
    expect((await service.read("anchors", ["e1", "e2"], "2026-11")).missing).toEqual(["e1"]);
  });

  test("a file of another recipe that arrives after a retire is not overwritten", async () => {
    const service = serve();
    await service.open();
    await service.answer(RETIRE_VECTOR_ROWS_PATH, { month: "2026-10", anchors: [anchor("earlier", axis(1))] });
    await service.checkpoint();
    await mkdir(join(root, "release"));
    await rename(snapshotFile("cold-2026-10.tar"), join(root, "release/cold-2026-10.tar"));
    const saved = await Bun.file(join(root, "release/cold-2026-10.tar")).bytes();

    await service.open({ ...RECIPE, event_prefix: "news: " });
    await service.answer(RETIRE_VECTOR_ROWS_PATH, { month: "2026-10", anchors: [anchor("later", axis(2))] });
    await copyFile(join(root, "release/cold-2026-10.tar"), snapshotFile("cold-2026-10.tar"));

    expect(await service.post(CHECKPOINT_VECTOR_STORE_PATH))
      .toMatchObject({ status: 409, body: { code: "VECTOR_STALE_MONTH" } });
    expect(await fileBytes("cold-2026-10.tar")).toEqual(saved);
  });

  test("a month the snapshot carries is written only once it is loaded", async () => {
    const directory = { relative: "snapshot", path: join(root, "snapshot") };
    const head = "20261224T000000000Z-000000000000";
    const draft = (files: string[], carried_files: string[]) => writeSnapshotDraft(directory, {
      version: STATE_CONTRACT_VERSION, head_snapshot_id: head, base_snapshot_id: head, encoder: RECIPE,
      lifecycle_settings: {}, story_days: { covered: [], missing: [] }, consumed_facts: [], integrity: "invalid",
      input_coverage: "complete", unresolved_count: 0, files, carried_files,
    });
    const service = serve();
    await service.open();
    await service.answer(RETIRE_VECTOR_ROWS_PATH, { month: "2026-11", anchors: [anchor("e1", axis(0))] });
    await service.checkpoint();
    // The snapshot holds the month, and this job has not downloaded it.
    await mkdir(join(root, "release"));
    await rename(snapshotFile("cold-2026-11.tar"), join(root, "release/cold-2026-11.tar"));
    await draft([], ["cold-2026-11.tar"]);
    await service.open();
    await service.upsert("events", [event("e2", axis(1))]);

    for (const [path, body] of [
      [RETIRE_VECTOR_ROWS_PATH, { month: "2026-11", anchors: [anchor("e2", axis(1))] }],
      [UPSERT_VECTOR_ROWS_PATH, { table: "anchors", month: "2026-11", rows: [anchor("e2", axis(1))] }],
      [DELETE_VECTOR_ROWS_PATH, { table: "anchors", month: "2026-11", ids: ["e1"] }],
    ] as const) {
      expect(await service.post(path, body)).toMatchObject({ status: 409, body: { code: "VECTOR_MONTH_NOT_LOADED" } });
    }
    expect((await service.checkpoint()).files).toEqual([{ file: "events.tar", table: "events", rows: 1 }]);

    // Persist-state downloads the month into the same directory.
    await rename(join(root, "release/cold-2026-11.tar"), snapshotFile("cold-2026-11.tar"));
    await draft(["cold-2026-11.tar"], []);
    expect(await service.answer(RETIRE_VECTOR_ROWS_PATH, { month: "2026-11", anchors: [anchor("e2", axis(1))] }))
      .toMatchObject({ retired: 1, removed: [{ table: "events", rows: 1 }] });
    expect((await service.checkpoint()).files).toContainEqual({ file: "cold-2026-11.tar", table: "anchors-2026-11", rows: 2 });
  });

  test("deleted rows leave their week, and an emptied table leaves no file", async () => {
    const service = serve();
    await service.open();
    await service.upsert("stories", [story("s1", "Flood in Kerala", axis(0))]);
    await service.upsert("clusters", [cluster("c1", "e1", axis(3))]);
    await service.checkpoint();

    expect(await service.answer(DELETE_VECTOR_ROWS_PATH, { table: "stories", ids: ["s1", "none"] }))
      .toEqual({ version, deleted: 1, stale: [] });
    expect(await service.checkpoint()).toEqual({
      version, removed: ["stories-2026-W52.tar"], files: [{ file: "clusters.tar", table: "clusters", rows: 1 }],
    });
  });

  test("a file that is not a table file is refused", async () => {
    await Bun.write(snapshotFile("events.tar"), "not a tar");
    const service = serve();
    expect(await service.post(OPEN_VECTOR_STORE_PATH, { directory: "snapshot", recipe: RECIPE }))
      .toMatchObject({ status: 422, body: { code: "VECTOR_SNAPSHOT_UNREADABLE" } });
  });
});

describe("refusals and routes", () => {
  test("a row that breaks its declared table writes nothing", async () => {
    const service = serve();
    await service.open();
    const good = story("s1", "Flood in Kerala", axis(0));
    for (const bad of [
      { ...good, story_id: "s2", meaning: [1, 0, 0] },
      { ...good, story_id: "s2", meaning: [0, 0, 0, 0] },
      { ...good, story_id: "s2", observed_at: "yesterday" },
      { ...good, story_id: "s2", headline: "unknown column" },
      { ...good, story_id: "s2", revision: "0".repeat(64) },
      good,
    ]) {
      expect(await service.post(UPSERT_VECTOR_ROWS_PATH, { table: "stories", rows: [good, bad] }))
        .toMatchObject({ status: 400, body: { code: "VECTOR_INVALID_REQUEST" } });
    }
    expect((await service.read("stories", ["s1"])).missing).toEqual(["s1"]);
  });

  test("tables, months, limits and filters are checked against the declarations", async () => {
    const service = serve();
    await service.open();
    for (const [path, body] of [
      [UPSERT_VECTOR_ROWS_PATH, { table: "topics", rows: [{}] }],
      [READ_VECTOR_ROWS_PATH, { table: "anchors", ids: ["e1"] }],
      [READ_VECTOR_ROWS_PATH, { table: "events", ids: ["e1"], month: "2026-12" }],
      [SEARCH_VECTOR_ROWS_PATH, { table: "events", text: "flood", limit: 1 }],
      [SEARCH_VECTOR_ROWS_PATH, { table: "stories", text: "flood", limit: config.max_search_limit + 1 }],
      [SEARCH_VECTOR_ROWS_PATH, { table: "stories", text: "flood", limit: 1, filter: [{ column: "meaning", op: "in", values: ["x"] }] }],
      [OPEN_VECTOR_STORE_PATH, { directory: "snapshot", recipe: { ...RECIPE, precision: "float16" } }],
      [OPEN_VECTOR_STORE_PATH, { directory: "missing", recipe: RECIPE }],
    ] as const) {
      expect(await service.post(path, body)).toMatchObject({ status: 400, body: { code: "VECTOR_INVALID_REQUEST" } });
    }
  });

  test("operations wait for an open store, and unknown routes and methods are refused", async () => {
    const service = serve();
    expect(await service.post(CHECKPOINT_VECTOR_STORE_PATH)).toMatchObject({ status: 409, body: { code: "VECTOR_NOT_OPEN" } });
    expect(await (await service.send(GET_VECTOR_HEALTH_PATH)).json()).toMatchObject({ status: "ok", open: false });
    expect(await (await service.send(GET_VECTOR_SCHEMA_PATH)).json()).toHaveProperty("tables.stories.key", "story_id");
    expect((await service.send(UPSERT_VECTOR_ROWS_PATH)).status).toBe(405);
    expect((await service.send("/api/2026-12-27/unknown")).status).toBe(404);
  });
});

test("weeks follow ISO 8601 across a year boundary", () => {
  expect(isoWeekOf(new Date("2027-01-01T00:00:00Z"))).toBe("2026-W53");
  expect(isoWeekOf(new Date("2024-12-30T00:00:00Z"))).toBe("2025-W01");
  expect(keptWeeks(new Date("2027-01-06T00:00:00Z"), 3)).toEqual(["2026-W52", "2026-W53", "2027-W01"]);
});

test("the listener reports ready, answers health and stops when its owner closes stdin", async () => {
  const reservation = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  const port = reservation.port!;
  await reservation.stop(true);
  const child = Bun.spawn([process.execPath, join(import.meta.dir, "../src/serve-vector-api.ts"), "--port", String(port)], {
    cwd: repository, stdin: "pipe", stdout: "pipe", stderr: "ignore",
  });
  try {
    const reader = child.stdout.getReader();
    const decoder = new TextDecoder();
    let line = "";
    while (!line.includes("\n")) {
      const { value, done } = await reader.read();
      if (done) break;
      line += decoder.decode(value, { stream: true });
    }
    expect(VectorReadySchema.parse(JSON.parse(line))).toMatchObject({ port });
    const health = await fetch(`http://127.0.0.1:${port}${GET_VECTOR_HEALTH_PATH}`);
    expect(await health.json()).toMatchObject({ status: "ok" });
    child.stdin.end();
    expect(await child.exited).toBe(0);
  } finally {
    child.kill();
  }
}, 60_000);
