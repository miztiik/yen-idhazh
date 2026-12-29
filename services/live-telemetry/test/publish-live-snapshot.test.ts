/** Does one publication replace the live branch with a single commit of exactly the uncompacted rows? */
import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FeedHealthStateRowContract, FeedHealthStateRowSchema, LiveIndexSchema } from "@idhazh/common-contracts";
import {
  persistLedger, PlannerUnsupportedFormatError, readPlannerParquet,
} from "@idhazh/ledger-file-writer";
import { plannerRecordings } from "../../../packages/ledger-file-writer/test/planner-recordings";
import type { SkippedInput } from "../src/build-live-snapshot";
import { buildLiveRunRow } from "../src/build-live-run-row";
import {
  LIVE_CONTRACT_VERSION, PublishLiveSnapshotRequestSchema, RecordLiveRunRequestSchema,
} from "../src/declare-live-contracts";
import { publishLiveSnapshot } from "../src/publish-live-snapshot";
import { RefusedBranchError } from "../src/push-live-snapshot";
import { readLiveSettings } from "../src/read-live-settings";
import { recordLiveRun } from "../src/record-live-run";
import { settleLiveDay } from "../src/settle-live-day";
import {
  commitAndPush, git, gitRunner, liveRepository, removeRepositories, writeDailyIndex, writeFeedHealth,
  writePublished, writeRejected,
} from "./live-repository";

afterEach(removeRepositories);

function publish(
  work: string, today: string, at: string, dryRun = false, skipped: SkippedInput[] = [],
  record?: Awaited<ReturnType<typeof recordLiveRun>>,
) {
  return publishLiveSnapshot({ root: work, git: gitRunner(work) },
    PublishLiveSnapshotRequestSchema.parse({
      version: LIVE_CONTRACT_VERSION, today, dry_run: dryRun,
      ...(record === undefined ? {} : {
        record_file: record.file,
        record_commit: { base: record.delivery!.base!, commit: record.delivery!.commit! },
      }),
    }),
    { now: new Date(at), report: entry => skipped.push(entry) });
}

test("live packing keeps the recorded publisher and article request outcomes without modifying raw evidence", async () => {
  const root = await mkdtemp(join(process.cwd(), ".live-request-outcomes-check-"));
  try {
    const settings = await readLiveSettings(fileURLToPath(new URL("../../../", import.meta.url)));
    const ledger = settings.ledgers.find(entry => entry.registration.name === "feed-health-state")!;
    const seed = plannerRecordings().find(entry => entry.name === "feed-health-state")!.row;
    const row = FeedHealthStateRowSchema.parse({
      ...seed, publisher_id: "recorded-publisher", article_requests: 3,
      article_request_outcomes: [
        { http_status: 403, failure_code: "http", count: 2 },
        { http_status: 200, failure_code: "body-too-large", count: 1 },
      ],
    });
    const raw = await persistLedger({
      ledger: "feed-health-state", rowContract: FeedHealthStateRowContract,
      outputRoot: join(root, "state"), rows: [row], registryEntry: ledger.registration,
      ledgerSettings: settings.writer, period: { tier: "raw", covers: row.date },
    });
    const path = `state/${raw.files[0]!.path}`;
    const before = await readFile(join(root, path));
    const packed = await settleLiveDay({
      root, workspace: join(root, "live"), ledger, writer: settings.writer,
      day: row.date, files: [path], checkoutSha: "a".repeat(40),
    });
    expect(packed.failed).toBe(false);
    expect(packed.unreadable).toEqual([]);
    expect(packed.file?.rows).toBe(1);
    expect((await readPlannerParquet(packed.file!.path, "feed-health-state", FeedHealthStateRowContract)).rows)
      .toEqual([row]);
    expect(await readFile(join(root, path))).toEqual(before);
  } finally { await rm(root, { recursive: true, force: true }); }
}, 120_000);

test("historical planner rows leave a visible gap without making the live run fail", async () => {
  const repo = await liveRepository();
  const historical = await writeFeedHealth(repo.work, "2026-11-12", "historical-feed", "2026-11-03");
  const current = await writeFeedHealth(repo.work, "2026-11-12", "current-feed");
  await commitAndPush(repo.work, [historical, current]);
  await expect(readPlannerParquet(
    join(repo.work, historical), "feed-health-state", FeedHealthStateRowContract,
  )).rejects.toBeInstanceOf(PlannerUnsupportedFormatError);

  const skipped: SkippedInput[] = [];
  const { snapshot } = await publish(repo.work, "2026-11-12", "2026-11-12T10:50:00Z", false, skipped);
  expect(snapshot).toMatchObject({
    status: "pushed", set_aside_count: 0, failed_ledger_count: 0, rows_packed: 1, file_count: 1,
  });
  const index = LiveIndexSchema.parse(JSON.parse(await repo.bare("show", "live-telemetry:state/live/index.json")));
  expect(index.ledgers["feed-health-state"]!.days).toMatchObject([
    { covers: "2026-11-12", rows: 1, set_aside: 1 },
  ]);
  expect(skipped).toContainEqual({
    ledger: "feed-health-state", day: "2026-11-12", reason: "unreadable_raw_file", paths: [historical],
  });
  const row = buildLiveRunRow(RecordLiveRunRequestSchema.parse({
    version: LIVE_CONTRACT_VERSION, workflow_run_id: 100, workflow_run_attempt: 1,
    trigger_event: "schedule", publish_outcome: "success", snapshot,
  }), { now: new Date("2026-11-12T10:51:00Z"), checkout: "c".repeat(40) });
  expect(row.status).toBe("pushed");
}, 180_000);

test("a newer planner row version remains an unexpected unreadable input", async () => {
  const repo = await liveRepository();
  const day = "2026-11-12";
  const future = await writeFeedHealth(repo.work, day, "future-feed", "2026-12-29");
  const settings = await readLiveSettings(repo.work);
  const ledger = settings.ledgers.find(entry => entry.registration.name === "feed-health-state")!;
  const settled = await settleLiveDay({
    root: repo.work, workspace: join(repo.work, "live"), ledger, writer: settings.writer,
    day, files: [future], checkoutSha: "a".repeat(40),
  });
  expect(settled).toMatchObject({ file: null, unreadable: [future], historical: [], failed: false });
}, 120_000);

test("an unsupported-only day is certification-complete and names a reusable delivery key", async () => {
  const repo = await liveRepository();
  const historical = await writeFeedHealth(repo.work, "2026-11-12", "historical-feed", "2026-11-03");
  await commitAndPush(repo.work, [historical]);
  const now = new Date("2026-11-12T10:50:00Z");
  const first = await publish(repo.work, "2026-11-12", now.toISOString());
  expect(first.snapshot).toMatchObject({
    set_aside_count: 0, failed_ledger_count: 0, ledger_count: 0, file_count: 0,
  });
  const request = RecordLiveRunRequestSchema.parse({
    version: LIVE_CONTRACT_VERSION, workflow_run_id: 101, workflow_run_attempt: 1,
    trigger_event: "schedule", publish_outcome: "success", snapshot: first.snapshot,
  });
  const recorded = await recordLiveRun(
    { root: repo.work, stateRoot: "state", deliver: true, git: gitRunner(repo.work) }, request, now,
  );
  expect(recorded.status).toBe("pushed");
  const final = await publish(repo.work, "2026-11-12", now.toISOString(), false, [], recorded);
  expect(final.key).not.toBeNull();
  const index = LiveIndexSchema.parse(JSON.parse(await repo.bare("show", "live-telemetry:state/live/index.json")));
  expect(index.ledgers["feed-health-state"]).toBeUndefined();
}, 180_000);

test("a snapshot is one parentless commit, left alone while its rows are unchanged and replaced after compaction", async () => {
  const repo = await liveRepository();
  await commitAndPush(repo.work, [
    await writeDailyIndex(repo.work, "published", ["2026-11-10"]),
    await writePublished(repo.work, "2026-11-11", "ai-01"),
    await writePublished(repo.work, "2026-11-12", "ai-02"),
    await writeRejected(repo.work, "2026-11-12"),
  ]);
  const main = await repo.bare("rev-parse", "main");

  expect((await publish(repo.work, "2026-11-12", "2026-11-12T10:00:00Z", true)).snapshot.status).toBe("dry-run");
  expect(await repo.bare("for-each-ref", "refs/heads/live-telemetry")).toBe("");

  const first = (await publish(repo.work, "2026-11-12", "2026-11-12T10:50:00Z")).snapshot;
  expect(first).toMatchObject({ status: "pushed", previous_tip: null, ledger_count: 2, file_count: 3, rows_packed: 3 });
  expect(await repo.bare("rev-list", "--parents", "-n", "1", "live-telemetry")).toBe(first.commit_sha!);
  expect((await repo.bare("ls-tree", "-r", "--name-only", "live-telemetry")).split("\n")).toEqual([
    "state/live/feed-ingest-plan/rejected-articles/2026/11/12.parquet",
    "state/live/index.json",
    "state/live/published/2026/11/11.parquet",
    "state/live/published/2026/11/12.parquet",
  ]);
  const identity = await Bun.file(join(repo.work, "config", "data-delivery.json")).json() as { name: string; email: string };
  const epoch = Date.parse("2026-11-12T10:50:00Z") / 1000;
  expect(await repo.bare("show", "--no-patch", "--format=%an <%ae>|%cn <%ce>|%at|%ct", "live-telemetry"))
    .toBe(`${identity.name} <${identity.email}>|${identity.name} <${identity.email}>|${epoch}|${epoch}`);

  // A planner file gets a new random file id on every build, so only its rows can say it is unchanged.
  const published = LiveIndexSchema.parse(JSON.parse(await repo.bare("show", "live-telemetry:state/live/index.json")));
  const again = (await publish(repo.work, "2026-11-12", "2026-11-12T11:50:00Z")).snapshot;
  expect(again).toMatchObject({ status: "unchanged", previous_tip: first.commit_sha, commit_sha: null, ledgers_changed: 0 });

  await commitAndPush(repo.work, [await writeDailyIndex(repo.work, "published", ["2026-11-10", "2026-11-11"])]);
  const moved = (await publish(repo.work, "2026-11-13", "2026-11-13T00:50:00Z")).snapshot;
  expect(moved).toMatchObject({ status: "pushed", previous_tip: first.commit_sha, ledgers_changed: 1 });
  expect(await repo.bare("rev-list", "--count", "live-telemetry")).toBe("1");
  const index = LiveIndexSchema.parse(JSON.parse(await repo.bare("show", "live-telemetry:state/live/index.json")));
  expect(index.ledgers.published).toMatchObject({ compact_through: "2026-11-11", days: [{ covers: "2026-11-12", rows: 1 }] });
  // The same rows render to new bytes on every build, so the day nothing touched keeps its published file.
  expect(index.ledgers.published!.days[0]!.file_sha256).toBe(published.ledgers.published!.days[1]!.file_sha256);
  expect(index.ledgers["rejected-articles"]!.days[0]!.file_sha256)
    .toBe(published.ledgers["rejected-articles"]!.days[0]!.file_sha256);
  expect(await repo.bare("rev-parse", "main^")).toBe(main);
  expect(await git(repo.work, "diff", "--cached", "--name-only")).toBe("");
}, 180_000);

test("an unreadable raw file is left out, counted and reported while the rest of its day is packed", async () => {
  const repo = await liveRepository();
  const broken = "state/raw/published/2026/11/12/00000000-0000-8000-8000-000000000000.parquet";
  const alone = "state/raw/published/2026/11/11/00000000-0000-8000-8000-000000000001.parquet";
  const good = await writePublished(repo.work, "2026-11-12", "ai-01");
  for (const path of [broken, alone]) {
    await mkdir(dirname(join(repo.work, path)), { recursive: true });
    await Bun.write(join(repo.work, path), "not a parquet file");
  }
  await commitAndPush(repo.work, [good, broken, alone]);

  const skipped: SkippedInput[] = [];
  const { snapshot } = await publish(repo.work, "2026-11-12", "2026-11-12T10:50:00Z", false, skipped);
  expect(snapshot).toMatchObject({ status: "pushed", set_aside_count: 2, failed_ledger_count: 0, rows_packed: 1, file_count: 1 });
  const index = LiveIndexSchema.parse(JSON.parse(await repo.bare("show", "live-telemetry:state/live/index.json")));
  expect(index.ledgers.published!.days).toMatchObject([{ covers: "2026-11-12", rows: 1, set_aside: 1 }]);
  expect(skipped).toEqual([
    { ledger: "published", day: "2026-11-11", reason: "unreadable_raw_file", paths: [alone] },
    { ledger: "published", day: "2026-11-12", reason: "unreadable_raw_file", paths: [broken] },
  ]);
  expect(await readFile(join(repo.work, broken), "utf8")).toBe("not a parquet file");
}, 180_000);

test("publication never targets main or the remote default branch", async () => {
  for (const [defaultBranch, liveBranch] of [["main", "main"], ["trunk", "trunk"]] as const) {
    const repo = await liveRepository({ defaultBranch, liveBranch });
    await expect(publish(repo.work, "2026-11-12", "2026-11-12T10:50:00Z")).rejects.toBeInstanceOf(RefusedBranchError);
    expect(await repo.bare("rev-list", "--count", defaultBranch)).toBe("1");
  }
}, 120_000);
