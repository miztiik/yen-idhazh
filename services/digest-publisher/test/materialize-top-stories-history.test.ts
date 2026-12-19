/** Does Top stories read the exact base day's compact and late raw evidence? */
import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { COMPACT_INDEX_VERSION } from "@idhazh/common-contracts";
import { persistLedger, readLedgerParquet } from "@idhazh/ledger-file-writer";
import { DigestDaySchema } from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import { projectTopStoriesObservations } from "../../../backend/digest-publication/src/project-top-stories-observations";
import { settleTopStoriesObservations } from "../../../backend/digest-publication/src/settle-top-stories-observations";
import { serializeDigestDay } from "../../../backend/digest-publication/src/serialize-digest-artifacts";
import { SELECTION_RUN_ROW_VERSION, SelectionRunRowSchema } from "../../../backend/digest-publication/src/top-stories-ledger-rows";
import { selectTopStories } from "../../top-stories/src/select-top-stories";
import { TopStoriesPolicySchema } from "../../cluster-stories/src/declare-top-stories-client-contracts";
import { materializeTopStoriesHistory } from "../src/materialize-top-stories-history";
import { PublisherBaseSnapshot } from "../src/publisher-base-snapshot";
import { stageTopStoriesObservations } from "../src/stage-top-stories-observations";

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

test("reads compact and raw records together and rejects incomplete indexes", async () => {
  const root = resolve(`top-stories-history-${randomUUID()}`);
  const repo = join(root, "repo");
  const snapshots: PublisherBaseSnapshot[] = [];
  const date = "2026-12-18";
  const at = `${date}T12:00:00Z`;
  const run_id = `${date}-1`;
  const writer = {
    run_id, attempt: 1, job: "assemble", shard: 0, producer: "services.digest_publisher",
    git_sha: "a".repeat(40), pipeline_name: "digest", task_name: "assemble",
  };
  const day = DigestDaySchema.parse({
    date, generated_at: at, partial: false, items_planned: 0, items_failed: 0,
    runs: [{ n: 1, at, completed_at: at, run_id, items_added: 0 }], items: [], leads: [],
  });
  const policy = TopStoriesPolicySchema.parse({});
  const selection = selectTopStories({
    date, now: at, items: [], story_clusters: [], watchlist: [], desk_names: {}, policy,
  });
  const row = projectTopStoriesObservations({ digestJson: serializeDigestDay(day), selection, policy, writer }).run!;
  try {
    await mkdir(join(repo, "backend", "var"), { recursive: true });
    git(root, "init", "--bare", join(root, "origin.git"));
    git(root, "init", "-b", "main", repo);
    git(repo, "config", "user.name", "Publisher test");
    git(repo, "config", "user.email", "test@example.com");
    git(repo, "remote", "add", "origin", join(root, "origin.git"));
    const common = {
      ledger: "selection-runs", rowContract: { schema: SelectionRunRowSchema, schemaVersion: SELECTION_RUN_ROW_VERSION },
      outputRoot: join(repo, "state"), writerContext: writer,
      registryEntry: { name: "selection-runs", family: "top-stories", grain: "raw-and-compact" as const,
        lifecycle_status: "active" as const, prefix: ["top-stories", "selection-runs"] },
      ledgerSettings: { format: "parquet" as const, compression_raw: "snappy" as const, compression_compact: "snappy" as const },
      rows: [row],
    };
    const raw = await persistLedger({ ...common, period: { tier: "raw", covers: date } });
    if (raw.status !== "written") throw new Error("Expected a raw ledger file");
    const stored = await readLedgerParquet(join(repo, "state", ...raw.files[0]!.path.split("/")),
      "selection-runs", common.rowContract);
    const compact = await persistLedger({
      ...common, rows: stored.rows, period: { tier: "compact", period: "daily", covers: date, builtFrom: 1 },
    });
    if (compact.status !== "written") throw new Error("Expected a compact ledger file");
    const retriedRow = { ...row, items_in: 1, assembly_git_sha: "b".repeat(40) };
    const retry = await persistLedger({
      ...common, writerContext: { ...writer, attempt: 2 }, rows: [retriedRow],
      period: { tier: "raw", covers: date },
    });
    if (retry.status !== "written") throw new Error("Expected a retried ledger file");
    const bytes = await readFile(join(repo, "state", ...compact.files[0]!.path.split("/")));
    for (const period of ["yearly", "monthly", "daily"]) {
      const path = join(repo, "state", "compact", "top-stories", "selection-runs", "index", `${period}.json`);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, JSON.stringify({
        version: COMPACT_INDEX_VERSION, ledger: "selection-runs", period, coverage: [],
        entries: period === "daily" ? [{ covers: date, rows: 1, bytes: bytes.length }] : [],
      }));
    }
    git(repo, "add", "state");
    git(repo, "commit", "-m", "Record base");
    git(repo, "push", "origin", "main");
    const make = async () => {
      const snapshot = await PublisherBaseSnapshot.create({
        repository: repo, scratchParent: join(repo, "backend", "var"),
        control: { deadline: performance.now() + 180_000 },
        limits: { maxFiles: 50, maxFileBytes: 1_000_000, maxTotalBytes: 5_000_000 },
      });
      snapshots.push(snapshot);
      return snapshot;
    };
    const base = await make();
    const held = await materializeTopStoriesHistory({ snapshot: base, date, ledger: "selection-runs" });
    expect(held.baseCommit).toBe(git(repo, "rev-parse", "HEAD"));
    expect(held.compact[0]?.rows[0]?.row).toEqual(row);
    const settled = settleTopStoriesObservations({
      date, runId: run_id, projected: { selected: [], run: { ...retriedRow, assembly_git_sha: writer.git_sha } },
      selectedFiles: [], runFiles: [...held.compact, ...held.raw],
    });
    expect(settled.run).toEqual(retriedRow);
    expect(settled.sameRun).toBe(true);
    const stagedBase = await make();
    const staged = await stageTopStoriesObservations({
      snapshot: stagedBase, digestJson: serializeDigestDay(day), selection, policy, writer,
      settings: common.ledgerSettings, runRegistration: common.registryEntry,
      selectedRegistration: { ...common.registryEntry, name: "selected-top-stories",
        prefix: ["top-stories", "selected-top-stories"] },
      control: { deadline: performance.now() + 180_000 }, maxFileBytes: 1_000_000,
    });
    expect(staged.writes).toHaveLength(1);
    const batch = await stagedBase.prepare({ writes: staged.writes, deletions: [], permissions: staged.permissions });
    expect(batch.operations).toHaveLength(1);
    expect(batch.operations[0]?.kind).toBe("add");
    const draftBase = await make();
    const draftWriter = { ...writer, attempt: 2 };
    const drafted = await persistLedger({
      ...common, outputRoot: join(draftBase.outputRoot, "state"), writerContext: draftWriter,
      period: { tier: "raw", covers: date },
    });
    if (drafted.status !== "written") throw new Error("Expected a draft receipt");
    const draftPath = `state/${drafted.files[0]!.path}`;
    const reused = await stageTopStoriesObservations({
      snapshot: draftBase, digestJson: serializeDigestDay(day), selection, policy, writer: draftWriter,
      settings: common.ledgerSettings, runRegistration: common.registryEntry,
      selectedRegistration: { ...common.registryEntry, name: "selected-top-stories",
        prefix: ["top-stories", "selected-top-stories"] },
      control: { deadline: performance.now() + 180_000 }, maxFileBytes: 1_000_000,
      drafts: { run: draftPath },
    });
    expect(reused.writes).toEqual([{ kind: "add", path: draftPath, sourcePath: draftPath }]);
    const rivalBase = await make();
    const rival = await persistLedger({
      ...common, outputRoot: join(rivalBase.outputRoot, "state"),
      writerContext: { ...draftWriter, git_sha: "b".repeat(40) }, period: { tier: "raw", covers: date },
    });
    if (rival.status !== "written") throw new Error("Expected a rival draft");
    const rivalPath = `state/${rival.files[0]!.path}`;
    const own = await stageTopStoriesObservations({
      snapshot: rivalBase, digestJson: serializeDigestDay(day), selection, policy, writer: draftWriter,
      settings: common.ledgerSettings, runRegistration: common.registryEntry,
      selectedRegistration: { ...common.registryEntry, name: "selected-top-stories",
        prefix: ["top-stories", "selected-top-stories"] },
      control: { deadline: performance.now() + 180_000 }, maxFileBytes: 1_000_000,
      drafts: { run: rivalPath },
    });
    expect(own.writes).toHaveLength(1);
    expect(own.writes[0]?.path).not.toBe(rivalPath);
    git(repo, "rm", "state/compact/top-stories/selection-runs/index/yearly.json");
    git(repo, "commit", "-m", "Remove index");
    git(repo, "push", "origin", "main");
    await expect(materializeTopStoriesHistory({ snapshot: await make(), date, ledger: "selection-runs" }))
      .rejects.toThrow("compact indexes are incomplete");
  } finally {
    for (const snapshot of snapshots) await snapshot.dispose();
    await rm(root, { recursive: true, force: true });
  }
}, 240_000);
