import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { z } from "zod";
import { createGraphApp } from "../src/create-graph-app";
import type { GraphEvent } from "../src/create-graph-event";
import * as paths from "../src/declare-api-paths";
import {
  CheckpointGraphStoreResultSchema, GRAPH_CONTRACT_VERSION, GraphReadySchema, OpenGraphStoreResultSchema,
  ReadGraphChangesResultSchema, ReadGraphNeighbourhoodResultSchema, ReadGraphNodesResultSchema,
  RecordGraphChangesResultSchema, ResolveGraphIdsResultSchema, RetireGraphRecordsResultSchema,
  UpsertGraphRecordsResultSchema, WriteGraphAliasesResultSchema, WriteGraphProposalsResultSchema,
  type EdgeKind, type GraphChange, type NodeKind,
} from "../src/declare-graph-contracts";
import { loadGraphConfig, type GraphConfig } from "../src/load-graph-config";
import { nameGraphEdge } from "../src/upsert-graph-records";

const repository = resolve(import.meta.dir, "../../..");
// Scratch stays in the checkout's ignored run folder.
const scratch = join(repository, "backend/var/store-graph-test");
const version = GRAPH_CONTRACT_VERSION;
const NOW = "2026-12-27T00:00:00.000Z";

let config: GraphConfig;
let root: string;
const opened: { close: () => Promise<void> }[] = [];
beforeAll(async () => {
  config = await loadGraphConfig(repository);
});
beforeEach(async () => {
  root = join(scratch, randomUUID());
  await mkdir(join(root, "snapshot"), { recursive: true });
});
afterEach(async () => {
  for (const app of opened.splice(0)) await app.close();
  await rm(root, { recursive: true, force: true });
});

const node = (id: string, kind: NodeKind, extra: Record<string, unknown> = {}) => ({
  id, kind, name: kind === "story" ? null : `name of ${id}`, props: {}, state: null, created_at: "2026-12-20T08:00:00Z",
  last_report_at: null, retired_at: null, cold_month: null, ...extra,
});
const member = (source_id: string, target_id: string, extra: Record<string, unknown> = {}) => ({
  kind: "member_of", source_id, target_id, weight: null, weight_kind: null, weight_version: null, evidence: {},
  created_at: "2026-12-20T08:00:00Z", retired_at: null, ...extra,
});
const link = (kind: "follows" | "related", source_id: string, target_id: string, extra: Record<string, unknown> = {}) =>
  member(source_id, target_id, { kind, weight: 0.8, weight_kind: "relation", weight_version: "2026-12-27", ...extra });
const change = (change_id: string, decided_at: string, extra: Partial<GraphChange> = {}): GraphChange => ({
  change_id, op: "join", level: "story_cluster", subject_id: "c1", from_ids: [], to_ids: ["e1"], weight: 0.91,
  evidence: { shared: ["acme"] }, reason: "centroid above the floor", rule_version: "2026-12-27", decided_at, ...extra,
});

function serve(now = NOW) {
  const events: GraphEvent[] = [];
  const app = createGraphApp({ config, root, now: () => new Date(now), writeEvent: event => { events.push(event); } });
  opened.push(app);
  const send = (path: string, init?: RequestInit) => app.fetch(new Request(`http://127.0.0.1${path}`, init));
  const post = async (path: string, body: Record<string, unknown> = {}) => {
    const response = await send(path, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ version, ...body }),
    });
    return { status: response.status, body: await response.json() as Record<string, unknown> };
  };
  const call = async <Result>(path: string, result: z.ZodType<Result>, body: Record<string, unknown> = {}) => {
    const reply = await post(path, body);
    expect(reply).toMatchObject({ status: 200 });
    return result.parse(reply.body);
  };
  const open = (directory = "snapshot") => call(paths.OPEN_GRAPH_STORE_PATH, OpenGraphStoreResultSchema, { directory });
  const nodes = (list: unknown[]) => call(paths.UPSERT_GRAPH_NODES_PATH, UpsertGraphRecordsResultSchema, { nodes: list });
  const edges = (list: unknown[]) => call(paths.UPSERT_GRAPH_EDGES_PATH, UpsertGraphRecordsResultSchema, { edges: list });
  const checkpoint = (change_retention_days = 7, change_months = 24) =>
    call(paths.CHECKPOINT_GRAPH_STORE_PATH, CheckpointGraphStoreResultSchema, { change_retention_days, change_months });
  const readKind = (kind: NodeKind, extra: Record<string, unknown> = {}) =>
    call(paths.READ_GRAPH_NODES_PATH, ReadGraphNodesResultSchema, { kind, limit: 100, ...extra });
  const around = (id: string, edge_kinds: EdgeKind[], extra: Record<string, unknown> = {}) =>
    call(paths.READ_GRAPH_NEIGHBOURHOOD_PATH, ReadGraphNeighbourhoodResultSchema,
      { id, edge_kinds, depth: 3, limit: 100, ...extra });
  const changes = (extra: Record<string, unknown> = {}) =>
    call(paths.READ_GRAPH_CHANGES_PATH, ReadGraphChangesResultSchema, { since: "2026-01-01T00:00:00Z", limit: 100, ...extra });
  const alias = (old_id: string, new_id: string) =>
    call(paths.WRITE_GRAPH_ALIASES_PATH, WriteGraphAliasesResultSchema, { aliases: [{ old_id, new_id, created_at: NOW }] });
  const current = async (list: string[]) =>
    (await call(paths.RESOLVE_GRAPH_IDS_PATH, ResolveGraphIdsResultSchema, { ids: list })).ids.map(each => each.current_id);
  const retire = (body: Record<string, unknown>) =>
    call(paths.RETIRE_GRAPH_RECORDS_PATH, RetireGraphRecordsResultSchema, { ids: [], month: "2026-12", ...body });
  const propose = (run_id: string, proposals: unknown[], checked_ids: string[]) =>
    call(paths.WRITE_GRAPH_PROPOSALS_PATH, WriteGraphProposalsResultSchema, { run_id, proposals, checked_ids });
  return {
    app, events, send, post, call, open, nodes, edges, checkpoint, readKind, around, changes, alias, current, retire,
    propose,
  };
}

/** Stories s1 and s2 in cluster c1 and s3 in c2, both clusters in event e1 of topic t1. */
async function seed(service: ReturnType<typeof serve>) {
  await service.open();
  await service.nodes([
    node("s1", "story"), node("s2", "story"), node("s3", "story"), node("c1", "story_cluster"),
    node("c2", "story_cluster"), node("e1", "event", { state: "active" }), node("t1", "topic"),
  ]);
  expect((await service.edges([
    member("s1", "c1"), member("s2", "c1"), member("s3", "c2"), member("c1", "e1"), member("c2", "e1"), member("e1", "t1"),
  ])).refused).toEqual([]);
}

const ids = (list: { id: string }[]) => list.map(item => item.id);

test("health and schema answer, and nothing runs before a directory is opened", async () => {
  const service = serve();
  expect(await (await service.send(paths.GET_GRAPH_HEALTH_PATH)).json()).toMatchObject({ status: "ok", store_open: false });
  const schema = await (await service.send(paths.GET_GRAPH_SCHEMA_PATH)).json() as Record<string, unknown>;
  expect(Object.keys(schema)).toEqual(expect.arrayContaining(["open", "read_nodes", "checkpoint", "change"]));
  expect((await service.send(paths.OPEN_GRAPH_STORE_PATH)).status).toBe(405);
  expect((await service.send("/api/2026-12-27/unknown")).status).toBe(404);
  expect(await service.post(paths.UPSERT_GRAPH_NODES_PATH, { nodes: [] }))
    .toMatchObject({ status: 409, body: { code: "GRAPH_NOT_OPEN" } });
  expect(await service.post(paths.OPEN_GRAPH_STORE_PATH, { directory: "snapshot/missing" }))
    .toMatchObject({ status: 409, body: { code: "GRAPH_DIRECTORY_MISSING" } });
  expect(await service.open()).toMatchObject({ started_empty: true, counts: { nodes: { story: 0 } } });

  // A file that is not a graph store is refused, and the store already open stays in use.
  await mkdir(join(root, "broken"));
  await Bun.write(join(root, "broken/graph.sqlite"), "not a database ".repeat(100));
  expect(await service.post(paths.OPEN_GRAPH_STORE_PATH, { directory: "broken" }))
    .toMatchObject({ status: 409, body: { code: "GRAPH_UNUSABLE" } });
  expect((await service.nodes([node("t1", "topic")])).written).toEqual(["t1"]);
});

test("the database refuses a record that breaks the tree and writes the rest of the batch", async () => {
  const service = serve();
  await seed(service);
  await service.nodes([node("s4", "story"), node("e2", "event")]);
  const outcome = await service.edges([
    member("c1", "e2"),                  // a second active parent
    member("s4", "t1"),                  // a story placed under a topic
    member("s4", "nowhere"),             // a dangling edge
    link("follows", "c1", "c1"),         // an edge to itself
    link("related", "e1", "e2"),         // a link between events
    link("follows", "c2", "c1"),
  ]);
  expect(outcome.refused.map(({ index, code }) => [index, code])).toEqual([
    [0, "SECOND_PARENT"], [1, "PARENT_KIND"], [2, "UNKNOWN_ENDPOINT"], [3, "SELF_EDGE"], [4, "LINK_KIND"],
  ]);
  expect(outcome.written).toEqual([nameGraphEdge("c2", "c1", "follows")]);
  expect((await service.nodes([node("c1", "event")])).refused).toMatchObject([{ id: "c1", code: "KIND_CHANGED" }]);

  // One batch moves a member to another parent, whichever order the two edges come in.
  const moved = await service.edges([member("c2", "e2"), member("c2", "e1", { retired_at: NOW })]);
  expect(moved.refused).toEqual([]);
  expect((await service.around("c2", ["member_of"], { direction: "out", depth: 1 })).nodes.map(each => each.id))
    .toEqual(["c2", "e2"]);

  expect(await service.post(paths.UPSERT_GRAPH_EDGES_PATH, { edges: [link("follows", "c1", "c2", { weight_kind: "cosine" })] }))
    .toMatchObject({ status: 400, body: { code: "GRAPH_INVALID_REQUEST" } });
});

test("a checkpoint refuses a story outside any story cluster and a follows cycle, and writes nothing", async () => {
  const service = serve();
  await seed(service);
  await service.nodes([node("s9", "story"), node("c3", "story_cluster")]);
  await service.edges([member("c3", "e1"), link("follows", "c1", "c2"), link("follows", "c2", "c3"), link("follows", "c3", "c1")]);
  const refused = await service.checkpoint();
  expect(refused).toMatchObject({ integrity: "invalid", file: null, violation_count: 4 });
  expect(refused.violations).toEqual([
    { rule: "MISSING_PARENT", id: "s9" },
    { rule: "CYCLE", id: "c1" }, { rule: "CYCLE", id: "c2" }, { rule: "CYCLE", id: "c3" },
  ]);
  expect(await Bun.file(join(root, "snapshot/graph.sqlite")).exists()).toBe(false);

  await service.edges([member("s9", "c3"), link("follows", "c3", "c1", { retired_at: NOW })]);
  expect(await service.checkpoint()).toMatchObject({ integrity: "valid", file: "graph.sqlite", violations: [] });
  expect(await Bun.file(join(root, "snapshot/graph.sqlite")).exists()).toBe(true);
});

test("a checkpointed file reopens to identical rows", async () => {
  const service = serve();
  await seed(service);
  await service.nodes([node("e2", "event", { props: { founder: "c2", sizes: [1, 2] } })]);
  await service.edges([link("related", "c1", "c2", { evidence: { gap_days: 3 } })]);
  await service.call(paths.WRITE_GRAPH_ALIASES_PATH, WriteGraphAliasesResultSchema,
    { aliases: [{ old_id: "e0", new_id: "e1", created_at: NOW }] });
  await service.call(paths.RECORD_GRAPH_CHANGES_PATH, RecordGraphChangesResultSchema,
    { changes: [change("x1", "2026-12-26T10:00:00Z")] });
  const proposal = { run_id: "run-1", proposals: [{ kind: "merge", node_ids: ["e1", "e2"] }], checked_ids: ["e1"] };
  await service.call(paths.WRITE_GRAPH_PROPOSALS_PATH, WriteGraphProposalsResultSchema, proposal);
  const contents = async (reader: ReturnType<typeof serve>) => ({
    kinds: await Promise.all((["story", "story_cluster", "event", "topic"] as const).map(kind =>
      reader.readKind(kind, { edge_kinds: ["member_of", "follows", "related"] }))),
    changes: await reader.changes(),
    aliases: await reader.call(paths.RESOLVE_GRAPH_IDS_PATH, ResolveGraphIdsResultSchema, { ids: ["e0"] }),
  });
  const before = await contents(service);
  const written = await service.checkpoint();
  expect(written).toMatchObject({ integrity: "valid", counts: { aliases: 1, changes: 1, proposals: 1 } });
  // One file holds the whole store: there is no journal beside it to publish.
  expect(await Bun.file(join(root, "snapshot/graph.sqlite-wal")).exists()).toBe(false);

  const next = serve();
  expect(await next.open()).toMatchObject({ started_empty: false, counts: written.counts });
  expect(await contents(next)).toEqual(before);
  const again = await next.call(paths.WRITE_GRAPH_PROPOSALS_PATH, WriteGraphProposalsResultSchema,
    { ...proposal, run_id: "run-2" });
  expect(again.proposals).toMatchObject([{ node_ids: ["e1", "e2"], agreeing_runs: 2 }]);
});

test("a merge alias resolves through later merges, and a merged id is not reused", async () => {
  const service = serve();
  await seed(service);
  await service.nodes([node("e2", "event"), node("e3", "event")]);
  expect((await service.alias("e1", "e2")).refused).toMatchObject([{ id: "e1", code: "HAS_MEMBERS" }]);

  await service.edges(["c1", "c2"].flatMap(each => [member(each, "e1", { retired_at: NOW }), member(each, "e2")]));
  expect(await service.alias("e1", "e2")).toMatchObject({ written: [{ id: "e1", current_id: "e2" }], refused: [] });
  await service.edges(["c1", "c2"].flatMap(each => [member(each, "e2", { retired_at: NOW }), member(each, "e3")]));
  expect((await service.alias("e2", "e3")).written).toEqual([{ id: "e2", current_id: "e3" }]);

  expect(await service.current(["e1", "e2", "e3", "unheard"])).toEqual(["e3", "e3", "e3", null]);
  expect((await service.nodes([node("e1", "event")])).refused).toMatchObject([{ id: "e1", code: "ID_ALIASED" }]);
  expect((await service.alias("e3", "e1")).refused).toMatchObject([{ code: "ALIAS_CYCLE" }]);
  expect((await service.alias("c1", "e3")).refused).toMatchObject([{ code: "ALIAS_KIND" }]);
  expect((await service.checkpoint()).integrity).toBe("valid");
});

test("a dormant event leaves a stub that linked story clusters resolve to, until the stub expires", async () => {
  const service = serve();
  await seed(service);
  await service.nodes([node("c3", "story_cluster"), node("e2", "event")]);
  await service.edges([member("c3", "e2"), member("e2", "t1"), link("follows", "c3", "c1")]);
  expect((await service.retire({ ids: ["t1", "gone"] })).refused.map(each => each.code))
    .toEqual(["HAS_LIVE_MEMBERS", "UNKNOWN_ID"]);

  const retired = await service.retire({ ids: ["e1"] });
  // e1 and the cluster c3 follows stay; its other cluster and all three stories leave.
  expect(retired.counts).toMatchObject({ retired: 2, removed_nodes: 4, expired_stubs: 0 });
  expect(ids((await service.readKind("event")).nodes)).toEqual(["e2"]);
  const across = await service.around("c3", ["follows", "member_of"], { direction: "out" });
  expect(ids(across.nodes)).toEqual(["c3", "c1", "e2", "e1", "t1"]);
  expect(across.nodes.find(each => each.id === "e1"))
    .toMatchObject({ name: "name of e1", state: "dormant", cold_month: "2026-12", retired_at: NOW });
  expect((await service.checkpoint()).integrity).toBe("valid");

  // An event too small for a signature leaves entirely, but a cluster c3 relates to still stays for that link.
  await service.nodes([node("e3", "event"), node("c4", "story_cluster"), node("s4", "story")]);
  await service.edges([member("s4", "c4"), member("c4", "e3"), link("related", "c3", "c4")]);
  expect((await service.retire({ history_only_ids: ["e3"] })).counts).toMatchObject({ retired: 1, removed_nodes: 2 });
  expect(await service.current(["e3", "c4"])).toEqual([null, "c4"]);
  expect((await service.checkpoint()).integrity).toBe("valid");

  expect((await service.retire({ expire_cold_months_before: "2026-12" })).expired_ids).toEqual([]);
  const expired = await service.retire({ expire_cold_months_before: "2027-01" });
  expect([expired.counts.expired_stubs, expired.expired_ids]).toEqual([3, ["c1", "c4", "e1"]]);
  expect(ids((await service.around("c3", ["follows", "related", "member_of"])).nodes)).toEqual(["c3", "e2", "t1"]);
  expect((await service.checkpoint()).integrity).toBe("valid");
});

test("a merge takes the old topic's stubs to the heir, their scores to the old topic dropped", async () => {
  const service = serve();
  await seed(service);
  await service.nodes([node("t2", "topic"), node("e2", "event")]);
  await service.edges([member("e2", "t2", { weight: 0.7, weight_kind: "cosine", weight_version: "v1" })]);
  await service.retire({ ids: ["e2"] });

  expect((await service.alias("t2", "t1")).refused).toEqual([]);
  const moved = await service.around("e2", ["member_of"], { direction: "out" });
  expect(ids(moved.nodes)).toEqual(["e2", "t1"]);
  expect(moved.edges).toMatchObject([{ source_id: "e2", target_id: "t1", weight: null, weight_version: null }]);
  expect((await service.checkpoint()).integrity).toBe("valid");
});

test("a merged id stays reserved after its heir leaves the store", async () => {
  const service = serve();
  await seed(service);
  await service.nodes([node("e0", "event"), node("c0", "story_cluster")]);
  expect((await service.alias("e0", "e1")).refused).toEqual([]);
  expect((await service.alias("c0", "c1")).refused).toEqual([]);

  // c1 leaves with its retired event, then the event's stub expires.
  await service.retire({ ids: ["e1"] });
  expect(await service.current(["c0"])).toEqual(["c1"]);
  await service.retire({ expire_cold_months_before: "2027-01" });
  expect(await service.current(["e0", "c0"])).toEqual(["e1", "c1"]);
  expect((await service.nodes([node("e0", "event"), node("c0", "story_cluster")])).refused.map(each => each.code))
    .toEqual(["ID_ALIASED", "ID_ALIASED"]);
  // Nothing merges into a node that has left.
  await service.nodes([node("e5", "event")]);
  expect((await service.alias("e5", "e0")).refused).toMatchObject([{ code: "UNKNOWN_ID" }]);
});

test("retiring keeps every story cluster a staying one links to, along the whole thread", async () => {
  const service = serve();
  await seed(service);
  await service.nodes([node("c3", "story_cluster"), node("e2", "event")]);
  await service.edges([member("c3", "e2"), member("e2", "t1"), link("follows", "c3", "c2"), link("follows", "c2", "c1")]);
  expect((await service.retire({ ids: ["e1"] })).counts.retired).toBe(3);
  expect(ids((await service.around("c3", ["follows"], { direction: "out" })).nodes)).toEqual(["c3", "c2", "c1"]);

  // The recovered event's earlier stubs stay, and so does a newer cluster one of them relates to.
  await service.nodes([node("e1", "event", { state: "active" }), node("c5", "story_cluster")]);
  await service.edges([member("c5", "e1"), link("related", "c2", "c5")]);
  expect((await service.retire({ ids: ["e1"] })).counts.retired).toBe(2);
  expect(ids((await service.around("c2", ["related"])).nodes)).toEqual(["c2", "c5"]);
});

test("no live node hangs from a retired one", async () => {
  const service = serve();
  await seed(service);
  await service.nodes([node("c3", "story_cluster"), node("e2", "event")]);
  await service.edges([member("c3", "e2"), link("follows", "c3", "c1")]);
  const stub = { retired_at: NOW, cold_month: "2026-12" };
  expect((await service.nodes([node("e1", "event", stub)])).refused).toMatchObject([{ code: "HAS_LIVE_MEMBERS" }]);

  await service.retire({ ids: ["e1"] });
  await service.nodes([node("c9", "story_cluster")]);
  expect((await service.edges([member("c9", "e1")])).refused).toMatchObject([{ code: "RETIRED_PARENT" }]);
  expect((await service.nodes([node("c1", "story_cluster")])).refused).toMatchObject([{ code: "RETIRED_PARENT" }]);

  // One batch may bring a cluster back with its event, or retire both, in either order.
  expect((await service.nodes([node("c1", "story_cluster"), node("e1", "event")])).refused).toEqual([]);
  expect((await service.nodes([node("e1", "event", stub), node("c1", "story_cluster", stub)])).refused).toEqual([]);
});

test("a file holding a live node under a stub fails its checkpoint, and expiry keeps the stub", async () => {
  const service = serve();
  await seed(service);
  await service.checkpoint();
  // The state a writer without the rule could leave behind.
  const file = new Database(join(root, "snapshot/graph.sqlite"));
  file.run("DROP TRIGGER IF EXISTS node_retires_after_its_members");
  file.run("UPDATE node SET retired_at = ?, cold_month = '2026-01' WHERE id = 'e1'", [NOW]);
  file.close();

  const next = serve();
  await next.open();
  expect((await next.checkpoint()).violations)
    .toEqual([{ rule: "RETIRED_PARENT", id: "c1" }, { rule: "RETIRED_PARENT", id: "c2" }]);
  expect((await next.retire({ expire_cold_months_before: "2027-01" })).counts.expired_stubs).toBe(0);
});

test("a run that sends its proposals over several calls keeps the earlier ones", async () => {
  const service = serve();
  await seed(service);
  await service.nodes([node("e2", "event"), node("e3", "event")]);
  const first = { kind: "merge", node_ids: ["e1", "e2"] };
  const second = { kind: "merge", node_ids: ["e1", "e3"] };
  await service.propose("run-1", [first], ["e1", "e2"]);
  // The first call of run-2 checks the events of the proposal its second call sends.
  await service.propose("run-2", [second], ["e1", "e2", "e3"]);
  expect((await service.propose("run-2", [first], ["e1", "e2"])).proposals).toMatchObject([{ agreeing_runs: 2 }]);
  await service.checkpoint();
  const next = serve();
  await next.open();
  expect((await next.propose("run-3", [first, second], [])).proposals.map(each => each.agreeing_runs)).toEqual([3, 2]);
});

test("older changes move to month files, are read back with the recent ones, and expire", async () => {
  const service = serve();
  await seed(service);
  const record = (list: GraphChange[]) =>
    service.call(paths.RECORD_GRAPH_CHANGES_PATH, RecordGraphChangesResultSchema, { changes: list });
  const all = [
    change("september", "2026-09-30T23:00:00Z"), change("october", "2026-10-05T00:00:00Z"),
    change("november", "2026-11-09T00:00:00Z"), change("early", "2026-12-01T00:00:00Z"),
    change("recent", "2026-12-26T00:00:00Z"),
  ];
  await record(all);
  expect(await record([all[4]!, change("recent", "2026-12-26T00:00:00Z", { reason: "another" })]))
    .toMatchObject({ recorded: ["recent"], refused: [{ index: 1, code: "CHANGE_ID_TAKEN" }] });

  // Two months of history are kept: September ended more than that ago.
  const monthFiles = ["changes-2026-10.jsonl.gz", "changes-2026-11.jsonl.gz", "changes-2026-12.jsonl.gz"];
  const written = await service.checkpoint(7, 2);
  expect(written.change_files).toEqual(monthFiles);
  expect(written.counts.changes).toBe(1);
  // A second checkpoint names the same files, so a retried job still lists them.
  expect((await service.checkpoint(7, 2)).change_files).toEqual(monthFiles);

  const next = serve();
  await next.open();
  const first = await next.changes({ limit: 3 });
  expect(first.changes.map(each => each.change_id)).toEqual(["october", "november", "early"]);
  const rest = await next.changes({ limit: 3, after: first.next });
  expect(rest).toMatchObject({ next: null, changes: [{ change_id: "recent", evidence: { shared: ["acme"] } }] });
  expect((await next.changes({ since: "2026-11-01T00:00:00Z", until: "2026-12-01T00:00:00Z" })).changes)
    .toMatchObject([{ change_id: "november" }]);

  await rm(join(root, "snapshot/changes-2026-11.jsonl.gz"));
  expect(await next.post(paths.READ_GRAPH_CHANGES_PATH, { since: "2026-11-01T00:00:00Z", limit: 10 }))
    .toMatchObject({ status: 409, body: { code: "GRAPH_HISTORY_MISSING" } });

  const later = serve("2027-02-10T00:00:00.000Z");
  await later.open();
  const expired = await later.checkpoint(7, 2);
  expect(expired.removed_files).toEqual(["changes-2026-10.jsonl.gz", "changes-2026-11.jsonl.gz"]);
  expect(await Bun.file(join(root, "snapshot/changes-2026-10.jsonl.gz")).exists()).toBe(false);
  expect((await later.changes()).changes.map(each => each.change_id)).toEqual(["early", "recent"]);
});

test("a proposal counts the runs that agree on it and goes when a re-check no longer finds it", async () => {
  const service = serve();
  await seed(service);
  await service.nodes([node("e2", "event")]);
  const merge = { kind: "merge", node_ids: ["e2", "e1"] };
  expect((await service.propose("run-1", [merge], ["e1", "e2"])).proposals)
    .toMatchObject([{ node_ids: ["e1", "e2"], agreeing_runs: 1 }]);
  // The same run again, or a second pass of it over the same events, counts once.
  expect((await service.propose("run-1", [merge, { kind: "merge", node_ids: ["e1", "e2"] }], ["e1"])).proposals)
    .toMatchObject([{ agreeing_runs: 1 }]);
  expect((await service.propose("run-1", [{ kind: "split", node_ids: ["e1"] }], ["e1", "e2"])).unseen).toEqual([]);
  // A run that did not check these events leaves the proposals as they were.
  expect((await service.propose("run-2", [], ["t1"])).unseen).toEqual([]);
  expect((await service.propose("run-2", [merge], ["e1"])).proposals).toMatchObject([{ agreeing_runs: 2 }]);
  await service.checkpoint();
  // Checked and not sent by the whole run: the checkpoint drops it, so finding it again starts over.
  expect((await service.propose("run-3", [], ["e2"])).unseen).toHaveLength(1);
  expect((await service.checkpoint()).counts.proposals).toBe(0);
  expect((await service.propose("run-4", [merge], ["e1"])).proposals).toMatchObject([{ agreeing_runs: 1 }]);
  expect((await service.propose("run-4", [{ kind: "split", node_ids: ["e1", "c9"] }], [])).refused)
    .toMatchObject([{ code: "UNKNOWN_ID" }]);
});

test("one split proposal names every event that leaves, however many", async () => {
  const service = serve();
  await seed(service);
  const leaving = Array.from({ length: 1_500 }, (_, n) => `e-${n}`);
  await service.nodes(leaving.map(id => node(id, "event")));
  expect((await service.propose("run-1", [{ kind: "split", node_ids: ["t1", ...leaving] }], ["t1"])).proposals)
    .toMatchObject([{ agreeing_runs: 1 }]);
});

test("reads page a kind by id and walk a neighbourhood by depth and direction up to a limit", async () => {
  const service = serve();
  await seed(service);
  const first = await service.readKind("story", { limit: 2, edge_kinds: ["member_of"] });
  expect(first).toMatchObject({ next: "s2", missing: [] });
  expect(first.edges.map(edge => [edge.source_id, edge.target_id])).toEqual([["s1", "c1"], ["s2", "c1"]]);
  expect(ids((await service.readKind("story", { limit: 2, after: first.next })).nodes)).toEqual(["s3"]);
  expect(await service.call(paths.READ_GRAPH_NODES_PATH, ReadGraphNodesResultSchema, { ids: ["t1", "nowhere"] }))
    .toMatchObject({ nodes: [{ id: "t1" }], missing: ["nowhere"] });

  expect(ids((await service.around("s1", ["member_of"], { direction: "out" })).nodes)).toEqual(["s1", "c1", "e1", "t1"]);
  const members = await service.around("e1", ["member_of"], { direction: "in" });
  expect(ids(members.nodes)).toEqual(["e1", "c1", "c2", "s1", "s2", "s3"]);
  expect(members).toMatchObject({ truncated: false });
  const near = await service.around("c1", ["member_of"], { depth: 1 });
  expect(ids(near.nodes)).toEqual(["c1", "e1", "s1", "s2"]);
  const capped = await service.around("t1", ["member_of"], { limit: 3 });
  expect(capped).toMatchObject({ truncated: true });
  expect(ids(capped.nodes)).toEqual(["t1", "e1", "c1"]);
  expect(capped.edges.map(edge => edge.source_id)).toEqual(["c1", "e1"]);

  expect(await service.post(paths.READ_GRAPH_NEIGHBOURHOOD_PATH, { id: "nowhere", edge_kinds: ["member_of"], depth: 1, limit: 5 }))
    .toMatchObject({ status: 404, body: { code: "GRAPH_UNKNOWN_ID" } });
  expect(await service.post(paths.READ_GRAPH_NODES_PATH, { kind: "story", limit: config.max_read_records + 1 }))
    .toMatchObject({ status: 400, body: { code: "GRAPH_INVALID_REQUEST" } });
  expect(service.events.filter(event => event.type === "store_graph_failed")).toHaveLength(2);
});

describe("listener", () => {
  test("reports ready, answers health and stops when its owner closes stdin", async () => {
    const reservation = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
    const port = reservation.port!;
    await reservation.stop(true);
    const child = Bun.spawn([process.execPath, join(import.meta.dir, "../src/serve-graph-api.ts"), "--port", String(port)], {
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
      expect(GraphReadySchema.parse(JSON.parse(line.slice(0, line.indexOf("\n"))))).toMatchObject({ port });
      const health = await fetch(`http://127.0.0.1:${port}${paths.GET_GRAPH_HEALTH_PATH}`);
      expect(await health.json()).toMatchObject({ status: "ok", store_open: false });
      child.stdin.end();
      expect(await child.exited).toBe(0);
    } finally {
      child.kill();
    }
  });
});
