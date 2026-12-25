/** Does a finished run reach its ledger, and does the final pass name only inputs it really published? */
import { afterEach, expect, test } from "bun:test";
import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { LiveIndexSchema } from "@idhazh/common-contracts";
import { buildLiveRunRow } from "../src/build-live-run-row";
import {
  LIVE_CONTRACT_VERSION, PublishLiveSnapshotRequestSchema, RecordLiveRunRequestSchema,
} from "../src/declare-live-contracts";
import type { LiveSnapshotReport, RecordLiveRunResult } from "../src/declare-live-contracts";
import { lookupLiveDelivery } from "../src/lookup-live-delivery";
import { publishLiveSnapshot } from "../src/publish-live-snapshot";
import { recordLiveRun } from "../src/record-live-run";
import { exitCodeFor, readRecordRequest, stepOutputs } from "../src/run-record-live-run";
import {
  commitAndPush, git, gitRunner, liveRepository, removeRepositories, writePublished,
} from "./live-repository";

afterEach(removeRepositories);

const DAY = "2026-11-12";
const NOW = new Date("2026-11-12T10:50:00Z");

const publish = (work: string, record?: RecordLiveRunResult) => publishLiveSnapshot({ root: work, git: gitRunner(work) },
  PublishLiveSnapshotRequestSchema.parse({
    version: LIVE_CONTRACT_VERSION, today: DAY,
    ...(record === undefined ? {} : {
      record_file: record.file, record_commit: { base: record.delivery!.base!, commit: record.delivery!.commit! },
    }),
  }), { now: NOW, report: () => {} });

const recordRequest = (snapshot: LiveSnapshotReport | null, changes: object = {}) => RecordLiveRunRequestSchema.parse({
  version: LIVE_CONTRACT_VERSION, workflow_run_id: 100, workflow_run_attempt: 1, trigger_event: "schedule",
  publish_outcome: "success", snapshot, ...changes,
});

const record = (work: string, snapshot: LiveSnapshotReport) => recordLiveRun(
  { root: work, stateRoot: "state", deliver: true, git: gitRunner(work) }, recordRequest(snapshot), NOW,
);

const lookup = (work: string, today = DAY) => lookupLiveDelivery({ root: work, git: gitRunner(work) }, today);

test("a landed run record refreshes the snapshot and names a key a fresh checkout recomputes", async () => {
  const repo = await liveRepository();
  await commitAndPush(repo.work, [await writePublished(repo.work, "2026-11-11", "ai-01")]);
  const job = await repo.clone("job");
  expect(await lookup(job)).toBeNull();

  const first = await publish(job);
  const filed = await record(job, first.snapshot);
  expect(filed).toMatchObject({ status: "pushed", delivery: { status: "landed", push_count: 1 } });
  expect(await repo.bare("log", "-1", "--format=%s", "main"))
    .toBe("live-telemetry: record 2026-11-12 run 100 (pushed, 1 ledgers)");

  const final = await publish(job, filed);
  expect(final.snapshot).toMatchObject({ status: "pushed", ledgers_changed: 0, ledgers_packed: 1 });
  expect(final.key).not.toBeNull();
  const index = LiveIndexSchema.parse(JSON.parse(await repo.bare("show", "live-telemetry:state/live/index.json")));
  expect(index.ledgers["live-telemetry-runs"]!.days).toMatchObject([{ covers: DAY, rows: 1 }]);

  const fresh = await repo.clone("fresh");
  expect(await lookup(fresh)).toBe(final.key);
  expect(await lookup(fresh, "2026-11-13")).not.toBe(final.key);

  const old = "state/raw/published/2026/10/31/old.parquet";
  await mkdir(dirname(join(fresh, old)), { recursive: true });
  await Bun.write(join(fresh, old), "outside the live window");
  await commitAndPush(fresh, [old]);
  expect(await lookup(fresh)).toBe(final.key);

  await commitAndPush(fresh, [await writePublished(fresh, DAY, "ai-02")]);
  expect(await lookup(fresh)).not.toBe(final.key);
}, 180_000);

test("the final pass names no key for an incomplete snapshot or for inputs that moved under the record", async () => {
  const broken = await liveRepository();
  const receipt = "state/raw/live-telemetry-runs/2026/11/12/00000000-0000-8000-8000-000000000000.parquet";
  await mkdir(dirname(join(broken.work, receipt)), { recursive: true });
  await Bun.write(join(broken.work, receipt), "cannot settle this run receipt");
  await commitAndPush(broken.work, [receipt]);
  const first = await publish(broken.work);
  expect((await publish(broken.work, await record(broken.work, first.snapshot))).key).toBeNull();

  const moved = await liveRepository();
  await commitAndPush(moved.work, [await writePublished(moved.work, "2026-11-11", "ai-01")]);
  const job = await moved.clone("job");
  const packed = await publish(job);
  await commitAndPush(moved.work, [await writePublished(moved.work, DAY, "ai-02")]);
  const filed = await record(job, packed.snapshot);
  expect(filed.delivery!.base).not.toBe(await git(job, "rev-parse", "HEAD"));
  expect((await publish(job, filed)).key).toBeNull();
}, 180_000);

test("the run row classifies every outcome and keeps counts within their bounds", async () => {
  const report: LiveSnapshotReport = {
    status: "pushed", branch: "live-telemetry", today: DAY, max_tail_days: 7, ledger_count: 2, file_count: 2,
    previous_tip: null, commit_sha: "a".repeat(40), tree_sha: "a".repeat(40), duration_ms: 12,
    consented_ledger_count: 3, ledgers_packed: 2, ledgers_changed: 2, files_packed: 2, rows_packed: 5,
    bytes_packed: 90, set_aside_count: 0, failed_ledger_count: 0,
  };
  const row = (snapshot: LiveSnapshotReport | null, changes: object = {}) =>
    buildLiveRunRow(recordRequest(snapshot, changes), { now: NOW, checkout: "c".repeat(40) });
  expect(row(report, { trigger_event: "" })).toMatchObject({ date: DAY, status: "pushed", trigger_event: "local" });
  expect(row({ ...report, ledgers_packed: 9, ledgers_changed: 9 })).toMatchObject({ ledgers_packed: 3, ledgers_changed: 3 });
  expect(row({ ...report, status: "unchanged" })).toMatchObject({ status: "unchanged", ledgers_changed: 0 });
  expect(row({ ...report, set_aside_count: 1 }).status).toBe("partial_failure");
  expect(row(report, { publish_outcome: "cancelled" })).toMatchObject({ status: "cancelled", ledgers_changed: 0 });
  expect(row(report, { publish_outcome: "failure" }).status).toBe("failed");
  expect(row(null, { trigger_event: "repository_dispatch" }))
    .toMatchObject({ status: "failed", trigger_event: "other", duration_ms: 0, consented_ledger_count: 0 });

  const request = await readRecordRequest({ LIVE_PUBLISH_OUTCOME: "failure" }, join("no", "such", "report.json"));
  expect(request).toMatchObject({ workflow_run_id: 0, workflow_run_attempt: 1, snapshot: null });
  const result: RecordLiveRunResult = {
    version: LIVE_CONTRACT_VERSION, date: DAY, status: "failed", file: "state/raw/live-telemetry-runs/x.parquet",
    delivery: { status: "stale", base: null, commit: null, push_count: 0, refusal_paths: [], detail: "" },
  };
  expect(exitCodeFor(result)).toBe(1);
  expect(stepOutputs(result)).toBe(`record_file=${result.file}\n`);
});
