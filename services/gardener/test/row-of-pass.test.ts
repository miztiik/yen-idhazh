/** Which row does a pass leave in the Gardener's record, and does the row's own contract hold the pass to its rules? */
import { describe, expect, test } from "bun:test";
import type { TaskContext } from "../src/declare-task-context";
import { createPass } from "../src/declare-task-pass";
import type { PassFields } from "../src/declare-task-pass";
import { rowOfPass } from "../src/row-of-pass";
import { buildRetentionPolicy } from "./build-task-context";
import { FileListing } from "../src/list-task-files";

const context: TaskContext = {
  repo_root: "unused", today: "2026-09-27", policy: buildRetentionPolicy(), run_id: "2026-09-27-18012345678", attempt: 2, job: "run-tasks", shard: 3,
  git_sha: "a".repeat(40), owned_folders: [], listing: await FileListing.fromPaths("unused", [], { folders: [] }), first_ledger_year: "2026",
  operator_range: null, period_range: null, time_left_ms: () => null,
};

const pass = (changes: Partial<PassFields> = {}) => createPass({
  collection: "state/traces", since: null, until: "2026-09-20", ceiling: 50, dry_run: false, seen: 10, selected: 7, taken: ["a", "b", "c"], bytes_freed: 4096,
  stopped_because: "exhausted", resume_from: null, ...changes,
});
const input = { task: "traces", context, durationMs: 1234, workEndedAt: "2026-09-27T00:40:00Z", downloadedBytes: 352914 } as const;

describe("a pass becomes a row under the name and identity of the run that took it", () => {
  test("carries the pass's own cells, and the run's identity, instant and measurements, which only the runner can say", () => {
    expect(rowOfPass(pass({ handled_through: "2026-09-19", stored_bytes: 81920 }), input)).toEqual({
      version: "2027-01-02", date: "2026-09-27", task: "traces", run_id: "2026-09-27-18012345678", attempt: 2, job: "run-tasks", shard: 3,
      since: null, until: "2026-09-20", max_deletes_per_run: 50, dry_run: false, candidates_seen: 10, selected: 7, deleted: 3, bytes_freed: 4096,
      stopped_because: "exhausted", fault: null, recovered: [], resume_from: null, handled_through: "2026-09-19", duration_ms: 1234,
      work_ended_at: "2026-09-27T00:40:00Z", cone_bytes: null, downloaded_bytes: 352914, fold_dry_run: null, folded_days: null, folded_files: null,
      folded_months: null, stored_bytes: 81920,
    });
  });

  test("counts what was taken as deleted on a dry run too, so a dry run's row says what a live pass would take", () => {
    expect(rowOfPass(pass({ dry_run: true }), input).deleted).toBe(3);
  });

  test("keeps a measurement nobody took as empty, which says it was not measured where 0 says it was", () => {
    expect(rowOfPass(pass(), { ...input, downloadedBytes: null }).downloaded_bytes).toBeNull();
    expect(rowOfPass(pass(), { ...input, downloadedBytes: 0 }).downloaded_bytes).toBe(0);
  });

  test("carries what a pass recovered from and why it stopped, in the words the row stores", () => {
    const row = rowOfPass(pass({
      stopped_because: "deferred", fault: "api-unavailable", resume_from: "12345", selected: 7, taken: ["a"], recovered: [{ note: "not-deletable", subject: "777" }],
    }), input);

    expect([row.stopped_because, row.fault, row.resume_from, row.recovered]).toEqual(["deferred", "api-unavailable", "12345", [{ note: "not-deletable", subject: "777" }]]);
  });

  test("refuses a pass that breaks a rule of the row, so a row that lies is never written", () => {
    expect(() => rowOfPass(pass({ stopped_because: "exhausted", resume_from: "12345" }), input)).toThrow();
    expect(() => rowOfPass(pass({ selected: 2 }), input)).toThrow();
    expect(() => rowOfPass(pass({ handled_through: "2026-09-27" }), input)).toThrow();
  });
});
