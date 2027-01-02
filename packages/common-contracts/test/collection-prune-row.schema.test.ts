/** Does a Gardener record row refuse every cross-field lie a hand-written row could tell, and keep its physical shape? */
import { expect, test } from "bun:test";
import { z } from "zod";
import {
  COLLECTION_PRUNE_ROW_VERSION, CollectionPruneRowContract, CollectionPruneRowSchema, GardenerFaultSchema,
  RecoveryNoteSchema, StopReasonSchema, stopFor,
} from "../src/index";

type Issue = { code: string; path: PropertyKey[] };
function issuesOf(value: unknown): Issue[] {
  const result = CollectionPruneRowSchema.safeParse(value);
  return result.success ? [] : result.error.issues.map(({ code, path }) => ({ code, path }));
}

// A ceiling-reached pass of the artifacts task, as the committed sample writes it.
const row = {
  version: "2026-10-01", date: "2026-09-27", task: "workflow-artifacts", run_id: "2026-09-27-18012345678",
  attempt: 1, job: "run-tasks", shard: 3, since: null, until: "2026-08-28", max_deletes_per_run: 50,
  dry_run: false, candidates_seen: 214, selected: 51, deleted: 50, bytes_freed: 804208640,
  stopped_because: "ceiling", fault: null, recovered: [], resume_from: "4529182755", handled_through: null,
  duration_ms: 41250, work_ended_at: "2026-09-27T00:47:12Z", cone_bytes: 15672361, downloaded_bytes: 0,
  fold_dry_run: null, folded_days: null, folded_files: null, folded_months: null,
};
// A pass that folded six day folders into 770 files while its window only reported.
const folding = { ...row, fold_dry_run: false, folded_days: 6, folded_files: 770, folded_months: 0 };
const withoutKeys = (keys: string[]) => Object.fromEntries(Object.entries(row).filter(([key]) => !keys.includes(key)));

const samples = [
  "a-compaction-that-recovered-three-periods", "a-dry-walk-that-counted-past-its-ceiling",
  "a-live-fold-beside-a-dry-window", "a-live-walk-past-a-member-github-kept", "a-pass-github-did-not-answer",
  "ceiling-reached", "exhausted-dry-run",
];
test("every committed sample row loads", async () => {
  for (const name of samples) {
    const sample = await Bun.file(new URL(`../../../tests/fixtures/contracts/collection-prune-row/${name}.json`, import.meta.url)).json();
    expect(issuesOf(sample)).toEqual([]);
  }
  expect(issuesOf(row)).toEqual([]);
  expect(issuesOf(folding)).toEqual([]);
});

// One case per cross-field rule: the cell that breaks it, and where the refusal sits.
const rules: [string, object, PropertyKey[]][] = [
  ["a job that runs no task", { job: "work" }, ["job"]],
  ["more selected than the listing yielded", { selected: 215, deleted: 50 }, ["selected"]],
  ["more deleted than the window held", { deleted: 52, max_deletes_per_run: null }, ["deleted"]],
  ["more deleted than the ceiling in force", { deleted: 51, max_deletes_per_run: 50 }, ["max_deletes_per_run"]],
  ["an exhausted pass with somewhere to resume", { stopped_because: "exhausted" }, ["resume_from"]],
  ["a ceiling pass that names no resume point", { resume_from: null }, ["resume_from"]],
  ["a fault beside a stop it does not end", { fault: "raised" }, ["fault"]],
  ["a deferred pass with no cause", { stopped_because: "deferred" }, ["fault"]],
  ["a window that ends before it starts", { since: "2026-08-29", until: "2026-08-28" }, ["since"]],
  ["a mark on the day the pass ran", { handled_through: "2026-09-27" }, ["handled_through"]],
  ["a mark after the day the pass ran", { handled_through: "2026-09-28" }, ["handled_through"]],
  ["a fold that does not say whether it deleted", { ...folding, fold_dry_run: null }, ["fold_dry_run"]],
  ["a fold with only some of its cells", { ...folding, folded_days: null }, ["fold_dry_run"]],
  ["a month count beside no fold", { folded_months: 0 }, ["fold_dry_run"]],
  ["a fold that replaced fewer files than days and months it settled", { ...folding, folded_files: 5, folded_months: 2 }, ["folded_files"]],
];
test("each cross-field rule refuses the one cell that breaks it", () => {
  for (const [name, patch, path] of rules) {
    expect(issuesOf({ ...row, ...patch }), name).toEqual([{ code: "custom", path }]);
  }
});

test("the boundaries of those rules stay open", () => {
  expect(issuesOf({ ...row, max_deletes_per_run: null, deleted: 51 })).toEqual([]);
  // A ceiling of 0 is a survey: it reports what it would take, so the ceiling does not bound the count.
  expect(issuesOf({ ...row, max_deletes_per_run: 0, deleted: 1 })).toEqual([]);
  expect(issuesOf({ ...row, since: "2026-08-28", until: "2026-08-28" })).toEqual([]);
  expect(issuesOf({ ...row, handled_through: "2026-09-26" })).toEqual([]);
  expect(issuesOf({ ...row, stopped_because: "exhausted", resume_from: null })).toEqual([]);
  expect(issuesOf({ ...row, stopped_because: "failed" })).toEqual([]);
  expect(issuesOf({ ...row, stopped_because: "failed", resume_from: null })).toEqual([]);
  expect(issuesOf({ ...folding, folded_files: 6 })).toEqual([]);
  expect(issuesOf({ ...folding, folded_months: 1, folded_files: 7 })).toEqual([]);
});

// Committed rows hold these words, so one that changes or goes stops an older file from reading.
test("the fault, note and stop words are the ones committed rows hold", () => {
  expect(GardenerFaultSchema.options).toEqual([
    "raised", "manual-action", "api-unavailable", "range-starts-late", "no-month-to-reopen", "packed-file-unreadable",
  ]);
  expect(RecoveryNoteSchema.options).toEqual([
    "repacked-from-raw", "recorded-lost", "reopened-month", "index-rebuilt", "set-aside", "carried-over", "not-deletable",
  ]);
  expect(StopReasonSchema.options).toEqual(["exhausted", "ceiling", "failed", "deferred"]);
});

test("a row stops for the stop its fault ends, and a pass that did not stop has no fault", () => {
  for (const fault of GardenerFaultSchema.options) {
    const stop = stopFor(fault);
    expect(StopReasonSchema.options).toContain(stop);
    expect(stop).toBe(fault === "raised" || fault === "manual-action" ? "failed" : "deferred");
    expect(issuesOf({ ...row, stopped_because: stop, fault })).toEqual([]);
    const other = stop === "failed" ? "deferred" : "failed";
    expect(issuesOf({ ...row, stopped_because: other, fault })).toEqual([{ code: "custom", path: ["fault"] }]);
  }
});

test("a row that carries a fault word or a note nobody declared is refused", () => {
  expect(issuesOf({ ...row, fault: "interrupted" })).toEqual([{ code: "invalid_value", path: ["fault"] }]);
  expect(issuesOf({ ...row, recovered: [{ note: "skipped", subject: "2026-09-20" }] })).toEqual([{ code: "invalid_value", path: ["recovered", 0, "note"] }]);
  for (const note of RecoveryNoteSchema.options) {
    expect(issuesOf({ ...row, recovered: [{ note, subject: "9472586502" }, { note, subject: "state/a/2026/09/20.csv" }] })).toEqual([]);
  }
});

test("a recovery names a period or a member, never a path out or text", () => {
  for (const subject of ["../config/gardener", "/etc", "a b", "", ".hidden", "2026-09-20\n"]) {
    expect(issuesOf({ ...row, recovered: [{ note: "set-aside", subject }] })).toEqual([{ code: "invalid_format", path: ["recovered", 0, "subject"] }]);
  }
  expect(issuesOf({ ...row, resume_from: "../x" })).toEqual([{ code: "invalid_format", path: ["resume_from"] }]);
  expect(issuesOf({ ...row, recovered: [{ note: "set-aside", subject: "2026-09-20", pid: 1 }] })).toEqual([{ code: "unrecognized_keys", path: ["recovered", 0] }]);
});

// The pattern admits dot segments and a doubled slash inside an id. The take engine refuses them where an id
// becomes a deletion target (services/gardener/src/read-member-id.ts); a recorded subject or resume point is
// printed and never read back as a path. Refusing them here changes the persisted contract.
test("a member id with a dot segment or a doubled slash still reads", () => {
  for (const spelling of ["a/../b", "a/./b", "a//b"]) {
    expect(issuesOf({ ...row, recovered: [{ note: "not-deletable", subject: spelling }] }), spelling).toEqual([]);
    expect(issuesOf({ ...row, resume_from: spelling }), spelling).toEqual([]);
  }
});

test("a row written before an additive cell existed reads, and says the cell was not filled", () => {
  const older = withoutKeys(["cone_bytes", "downloaded_bytes", "fault", "recovered", "handled_through", "fold_dry_run", "folded_days", "folded_files", "folded_months", "since"]);
  expect(CollectionPruneRowSchema.parse({ ...older, version: "2026-09-27" }) as unknown).toEqual({
    ...row, version: "2026-09-27", cone_bytes: null, downloaded_bytes: null, fault: null, recovered: [],
    handled_through: null, fold_dry_run: null, folded_days: null, folded_files: null, folded_months: null, since: null,
    stored_bytes: null,
  });
  expect(CollectionPruneRowSchema.parse(withoutKeys(["version"])).version).toBe(COLLECTION_PRUNE_ROW_VERSION);
  // A stamp can carry a time, as one changelog line does.
  expect(issuesOf({ ...row, version: "2026-10-03T18:00" })).toEqual([]);
  expect(issuesOf({ ...row, version: "last tuesday" })).toEqual([{ code: "invalid_format", path: ["version"] }]);
});

test("the cells every row must write, and the grammar of each, are enforced", () => {
  const words = ["job", "stopped_because"];
  for (const key of ["date", "task", "run_id", "attempt", "job", "shard", "max_deletes_per_run", "dry_run", "candidates_seen", "selected", "deleted", "bytes_freed", "stopped_because", "duration_ms", "work_ended_at"]) {
    expect(issuesOf(withoutKeys([key])), key).toEqual([{ code: words.includes(key) ? "invalid_value" : "invalid_type", path: [key] }]);
  }
  expect(issuesOf({ ...row, attempt: 0 })).toEqual([{ code: "too_small", path: ["attempt"] }]);
  expect(issuesOf({ ...row, cone_bytes: -1 })).toEqual([{ code: "too_small", path: ["cone_bytes"] }]);
  expect(issuesOf({ ...row, downloaded_bytes: -1 })).toEqual([{ code: "too_small", path: ["downloaded_bytes"] }]);
  expect(issuesOf({ ...row, stored_bytes: -1 })).toEqual([{ code: "too_small", path: ["stored_bytes"] }]);
  expect(issuesOf({ ...folding, folded_files: -1 })).toContainEqual({ code: "too_small", path: ["folded_files"] });
  expect(issuesOf({ ...folding, folded_months: -1 })).toContainEqual({ code: "too_small", path: ["folded_months"] });
  expect(issuesOf({ ...row, work_ended_at: "2026-09-27T00:47:12+00:00" })).toEqual([{ code: "invalid_format", path: ["work_ended_at"] }]);
  expect(issuesOf({ ...row, work_ended_at: "2026-09-27T00:47:12.500Z" })).toEqual([{ code: "invalid_format", path: ["work_ended_at"] }]);
  // A cross-field rule can add its own issue beside the field's, so the cell's own refusal is what is pinned here.
  expect(issuesOf({ ...row, handled_through: "2026-8-25" })).toContainEqual({ code: "invalid_format", path: ["handled_through"] });
  expect(issuesOf({ ...row, shard: 1.5 })).toEqual([{ code: "invalid_type", path: ["shard"] }]);
  expect(issuesOf({ ...row, extra: 1 })).toEqual([{ code: "unrecognized_keys", path: [] }]);
});

test("the row keeps the physical column order and types the ledger file is written with", () => {
  type Node = { type?: string | string[]; anyOf?: Node[] };
  const kindsOf = (node: Node): string[] =>
    node.anyOf !== undefined ? node.anyOf.flatMap(kindsOf) : [node.type ?? "enum"].flat();
  const json = z.toJSONSchema(CollectionPruneRowSchema, { io: "input" }) as { properties: Record<string, Node> };
  const note = json.properties.recovered as Node & { items: { properties: object } };
  expect(Object.keys(note.items.properties)).toEqual(["note", "subject"]);
  const columns = Object.entries(json.properties).map(([name, node]) => {
    const kinds = kindsOf(node);
    return `${name}:${kinds.filter(kind => kind !== "null").join("|")}${kinds.includes("null") ? "?" : ""}`;
  });
  expect(columns).toEqual([
    "version:string", "date:string", "task:string", "run_id:string", "attempt:integer", "job:string", "shard:integer",
    "since:string?", "until:string?", "max_deletes_per_run:integer?", "dry_run:boolean", "candidates_seen:integer",
    "selected:integer", "deleted:integer", "bytes_freed:integer", "stopped_because:string", "fault:string?",
    "recovered:array", "resume_from:string?", "handled_through:string?", "duration_ms:integer",
    "work_ended_at:string", "cone_bytes:integer?", "downloaded_bytes:integer?", "fold_dry_run:boolean?",
    "folded_days:integer?", "folded_files:integer?", "folded_months:integer?", "stored_bytes:integer?",
  ]);
});

test("the contract names the stamp it writes and keeps a newest-first changelog of at most five lines", () => {
  expect(CollectionPruneRowContract).toEqual({ schemaVersion: "2027-01-02", schema: CollectionPruneRowSchema });
  const metadata = CollectionPruneRowSchema.meta() as { version: string; changelog: { version: string; change: string; why: string }[] };
  expect(metadata.version).toBe(COLLECTION_PRUNE_ROW_VERSION);
  expect(metadata.changelog[0]!.version).toBe(metadata.version);
  const versions = metadata.changelog.map(entry => entry.version);
  expect(versions).toEqual([...versions].sort().reverse());
  expect(new Set(versions).size).toBe(versions.length);
  expect(metadata.changelog.length).toBeLessThanOrEqual(5);
  expect(metadata.changelog.every(entry => entry.change && entry.why)).toBe(true);
});
