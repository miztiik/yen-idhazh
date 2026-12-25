import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  COMPACT_INDEX_VERSION, CompactIndexSchema, WriterIdentitySchema, corpusReceiptContract,
} from "@idhazh/common-contracts";
import { commitPreparedBatch } from "@idhazh/data-delivery";
import { CORPUS_SETTINGS_PATH, CorpusSettingsSchema } from "@idhazh/harvest-corpus/config";
import { CORPUS_VERSION, CorpusRowSchema } from "@idhazh/harvest-corpus/contracts";
import { CORPUS_MANIFEST_NAME, corpusPartPath, hashBytes, readCorpusSnapshot } from "@idhazh/harvest-corpus/snapshot";
import { describeCorpusSnapshot } from "@idhazh/harvest-corpus/snapshot-reading";
import { persistLedger, readLedgerDay } from "@idhazh/ledger-file-writer";
import { prepareCorpusUpdate, encodePart } from "../../harvest-corpus/src/prepare-corpus-update";
import { writeCorpusParts, writeCorpusSeal } from "../../harvest-corpus/src/write-corpus-parts";
import { createPublisherReceipt } from "../src/create-publisher-receipt";
import { CORPUS_LEDGER } from "../src/digest-corpus-receipt-row";
import { PublisherBaseSnapshot } from "../src/publisher-base-snapshot";
import { CORPUS_HANDOFF_PATH } from "../src/read-digest-corpus-handoff";
import { createDigestCorpusStager } from "../src/stage-digest-corpus";
import type { CorpusStage } from "../src/stage-digest-corpus";

const project = resolve(import.meta.dir, "../../..");
const utc = new Date();
const day = utc.toISOString().slice(0, 10);
const previousMonth = new Date(Date.UTC(utc.getUTCFullYear(), utc.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
const ledgerSettings = { format: "parquet", compression_raw: "snappy", compression_compact: "zstd" } as const;
const registration = { name: CORPUS_LEDGER, family: CORPUS_LEDGER,
  prefix: [CORPUS_LEDGER], grain: "raw-and-compact", lifecycle_status: "active" } as const;
const digestPath = `frontend/public/digest/${day.replaceAll("-", "/")}/digest.json`;
const gitTestTimeout = 480_000;

function git(cwd: string, ...args: string[]): string {
  const env = { ...process.env, GIT_AUTHOR_NAME: "Corpus test", GIT_AUTHOR_EMAIL: "corpus@example.test",
    GIT_COMMITTER_NAME: "Corpus test", GIT_COMMITTER_EMAIL: "corpus@example.test" };
  const bare = cwd.endsWith(".git") ? ["--git-dir", cwd] : [];
  return execFileSync("git", [...bare, "-c", "core.autocrlf=false", ...args], {
    cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

async function file(root: string, path: string, bytes: Uint8Array | string) {
  const destination = join(root, ...path.split("/"));
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, bytes);
}

async function withCorpus(run: (fixture: Awaited<ReturnType<typeof prepareFixture>>) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "digest-corpus-test-"));
  const snapshots: PublisherBaseSnapshot[] = [];
  try { await run(await prepareFixture(root, snapshots)); }
  finally {
    for (const snapshot of snapshots) await snapshot.dispose();
    await rm(root, { recursive: true, force: true });
  }
}

async function prepareFixture(root: string, snapshots: PublisherBaseSnapshot[]) {
  const repo = join(root, "repo");
  const origin = join(root, "origin.git");
  const race = join(root, "race");
  git(root, "init", "--bare", "-b", "main", origin);
  git(root, "init", "-b", "main", repo);
  const settings = CorpusSettingsSchema.parse({
    ...JSON.parse(await readFile(join(project, ...CORPUS_SETTINGS_PATH.split("/")), "utf8")),
    capacity_rows: 2, monthly_refresh_percent: 50,
  });
  const manifestPath = `${settings.dataset_root}/${CORPUS_MANIFEST_NAME}`;
  const row = (name: string, captured_at: string) => CorpusRowSchema.parse({
    version: CORPUS_VERSION, url_key: hashBytes(Buffer.from(name)), text: `Clean text for ${name}.`,
    captured_at, truncated: false,
  });
  const old = encodePart([row("first", `${previousMonth}-01T00:00:00Z`)]);
  const held = encodePart([row("second", `${previousMonth}-02T00:00:00Z`)]);
  const baselineManifest = JSON.stringify({
    version: CORPUS_VERSION, rows: 2, rotation_month: previousMonth,
    month_capacity_rows: 2, month_refresh_percent: 50, opening_rows_remaining: 2, evicted_keys_this_month: [],
    parts: [old, held].map(part => ({ sha256: part.sha256, rows: part.rows.length, bytes: part.bytes.byteLength })),
  });
  await file(repo, CORPUS_SETTINGS_PATH, JSON.stringify(settings));
  await file(repo, "config/idhazh.json", JSON.stringify({ ledger: ledgerSettings }));
  await copyFile(join(project, "config", "ledgers.json"), join(repo, "config", "ledgers.json"));
  await file(repo, manifestPath, baselineManifest);
  for (const part of [old, held]) await file(repo, `${settings.dataset_root}/${corpusPartPath(part.sha256)}`, part.bytes);
  git(repo, "add", "--", "config", settings.dataset_root);
  git(repo, "commit", "-m", "Verified source corpus");
  git(repo, "remote", "add", "origin", origin);
  git(repo, "push", "origin", "main");
  const source = git(repo, "rev-parse", "HEAD");
  const openRacer = () => { git(root, "clone", origin, race); return race; };
  const writer = WriterIdentitySchema.parse({
    run_id: `${day}-91`, attempt: 2, job: "assemble", pipeline_name: "digest", task_name: "assemble",
    shard: 0, producer: "services.digest_publisher", git_sha: source,
  });
  const signal = new AbortController().signal;
  const control = { deadline: performance.now() + gitTestTimeout, signal };
  async function sealAt(preparedDay = day) {
    const scratchRoot = "backend/var/corpus-native-recording";
    const scratch = join(repo, ...scratchRoot.split("/"));
    await mkdir(scratch, { recursive: true });
    const baseline = await readCorpusSnapshot(join(repo, ...settings.dataset_root.split("/")), settings, signal);
    const prepared = prepareCorpusUpdate({
      baseline, settings, signal, month: preparedDay.slice(0, 7), publishersByFeed: new Map([["fixture", "fixture"]]),
      candidates: [{ row: row("new", `${preparedDay}T05:00:00.000Z`),
        sourceId: "fixture", wordCount: 100 }],
    });
    if (prepared.status !== "prepared") throw new Error("Sample must prepare a real update");
    const update = await writeCorpusParts(scratch, prepared, signal);
    const seal = await writeCorpusSeal(scratch, {
      version: CORPUS_VERSION, baseline_manifest_sha256: baseline.manifestSha256,
      update: { prepared_month: preparedDay.slice(0, 7), ...update },
      observation: {
        version: CORPUS_VERSION, run_id: writer.run_id, git_sha: writer.git_sha, attempt: writer.attempt,
        trigger: "scheduled", digest_date: day, observed_at_utc: `${preparedDay}T06:00:00.000Z`,
        status: "prepared", input_coverage: "read", fault_reason: null,
        ...describeCorpusSnapshot(prepared), rows_before: 2, new_rows: prepared.newRows, evicted_rows: prepared.evictedRows,
        observed_items: 1, eligible_articles: 1, invalid_items: 0, fetch_failed_items: 0,
        extract_failed_items: 0, quality_rejected_items: 0, truncated_candidates: 0,
      },
    });
    const sealPath = join(scratch, "seal.json");
    const handoff = {
      version: CORPUS_VERSION, identity: writer, digest_date: day, trigger: "scheduled", source_tip: source,
      input_root: "backend/var/corpus-input-does-not-exist", input_hashes: { "world-01.article.json": "a".repeat(64) },
      scratch_root: scratchRoot, seal_sha256: hashBytes(await readFile(sealPath)),
    };
    await file(repo, CORPUS_HANDOFF_PATH, JSON.stringify(handoff));
    return { seal, sealPath, handoff, scratch, prepared };
  }
  let moved = false;
  const snapshot = async () => {
    const options = {
      repository: repo, scratchParent: root, control,
      limits: { maxFiles: 100, maxFileBytes: 1024 * 1024, maxTotalBytes: 8 * 1024 * 1024 },
    };
    const result = moved ? await PublisherBaseSnapshot.create(options)
      : await PublisherBaseSnapshot.fromCheckedOutCommit({ ...options, expectedCommit: source });
    snapshots.push(result);
    return result;
  };
  const admit = (base: PublisherBaseSnapshot) => ({ snapshot: base, writer, date: day, control, source: "current" as const });
  const advance = (...paths: string[]) => {
    git(race, "add", "--", ...paths);
    git(race, "commit", "-m", "A second writer advanced main");
    git(race, "push", "origin", "main");
    moved = true;
    return git(race, "rev-parse", "HEAD");
  };
  async function prepareRequired(base: PublisherBaseSnapshot) {
    await file(base.outputRoot, digestPath, "Identical primary digest\n");
    return base.prepare({
      writes: [{ path: digestPath, sourcePath: digestPath, kind: "add" }], deletions: [],
      permissions: { add: [digestPath], delete: [], replace: [] },
    });
  }
  async function deliver(base: PublisherBaseSnapshot, optional: CorpusStage | null) {
    const required = await prepareRequired(base);
    const batch = { base_commit: base.baseCommit, operations: [...required.operations, ...(optional?.batch.operations ?? [])] };
    return commitPreparedBatch({
      batch, repository: repo, sourceRoot: base.outputRoot,
      permittedPaths: [digestPath, ...(optional ? Object.values(optional.permissions).flat() : [])],
      committer: { name: "Corpus test", email: "corpus@example.test" },
      message: "Publish verified corpus and digest", remainingDeadlineSeconds: gitTestTimeout / 1000,
    }, { confirmationPaths: [digestPath] });
  }
  return { repo, origin, openRacer, settings, manifestPath, baselineManifest, old, source, writer, sealAt, snapshot,
    admit, advance, prepareRequired, deliver };
}

async function receiptAt(snapshot: PublisherBaseSnapshot, stage: CorpusStage, covers = day) {
  const receipt = stage.batch.operations.find(operation => operation.path.startsWith(`state/raw/${CORPUS_LEDGER}/`));
  if (receipt?.kind !== "add") throw new Error("Expected an immutable corpus receipt");
  const path = join(snapshot.outputRoot, ...receipt.source_path.split("/"));
  const observed = await readLedgerDay({ ledger: CORPUS_LEDGER, day: covers, rawFiles: [path], contract: corpusReceiptContract });
  if (observed.rows.length !== 1) throw new Error("Expected one verified corpus receipt");
  return { receipt, path, stored: observed.rows[0]! };
}

test("stages the sealed addition, replacement, deletion and Python-readable receipt with the digest", () =>
  withCorpus(async fixture => {
    const { handoff, prepared } = await fixture.sealAt();
    const first = await fixture.snapshot();
    const staged = await createDigestCorpusStager()(fixture.admit(first));
    if (staged === null) throw new Error("Expected a verified optional group");
    const addition = `${fixture.settings.dataset_root}/${corpusPartPath(prepared.writeParts[0]!.sha256)}`;
    const deletion = `${fixture.settings.dataset_root}/${corpusPartPath(fixture.old.sha256)}`;
    const { receipt, path, stored } = await receiptAt(first, staged);
    expect(stored.row).toMatchObject({ status: "applied", new_rows: 1, evicted_rows: 1, rows_before: 2, rows_after: 2 });
    const required = await fixture.prepareRequired(first);
    const evidence = createPublisherReceipt({ writer: handoff.identity,
      batch: { base_commit: first.baseCommit, operations: [...required.operations, ...staged.batch.operations] } });
    expect(evidence.receipt).toMatchObject({
      base_commit: fixture.source,
      writes: [{ path: addition, kind: "add" }, { path: fixture.manifestPath, kind: "replace" },
        { path: digestPath, kind: "add" }, { path: receipt.path, kind: "add" }],
      deletions: [{ path: deletion, baseline: { mode: "100644" } }],
    });
    const part = staged.batch.operations.find(operation => operation.path === addition);
    if (part?.kind !== "add") throw new Error("Expected a staged new part");
    expect(await readFile(join(first.outputRoot, ...part.source_path.split("/")))).toEqual(Buffer.from(prepared.writeParts[0]!.bytes));
    expect(git(fixture.repo, "rev-parse", "HEAD")).toBe(fixture.source);
    expect(git(fixture.origin, "show", `main:${fixture.manifestPath}`)).toBe(fixture.baselineManifest);

    const python = String.raw`
import sys
from pathlib import Path
from idhazh import ledger
from idhazh.contracts.harvest_corpus_run import HarvestCorpusRun
from idhazh.contracts.ledger_name import LedgerName
state, day = Path(sys.argv[1]), sys.argv[2]
[row] = ledger.load_days(state, LedgerName.HARVEST_CORPUS_RUNS, [day], model=HarvestCorpusRun)
print(row.model_dump_json())
`;
    const state = resolve(dirname(path), "..", "..", "..", "..", "..");
    const readback = execFileSync(process.env.PYTHON ?? "python", ["-c", python, state, day], {
      cwd: project, env: { ...process.env, PYTHONPATH: join(project, "backend") },
      encoding: "utf8", timeout: gitTestTimeout / 2,
    });
    expect(JSON.parse(readback)).toEqual(stored.row);
  }), gitTestTimeout);

test("rechecks the sealed source on a real moved parent and stages only the digest and a diagnostic", () =>
  withCorpus(async fixture => {
    await fixture.sealAt();
    const stage = createDigestCorpusStager();
    const first = await fixture.snapshot();
    const staged = await stage(fixture.admit(first));
    if (staged === null) throw new Error("Expected staging before movement");
    const race = fixture.openRacer();
    await file(race, fixture.manifestPath, `${fixture.baselineManifest}\n`);
    const moved = fixture.advance(fixture.manifestPath);
    await expect(fixture.deliver(first, staged)).rejects.toMatchObject({ code: "base_moved", observedTip: moved, pushCount: 0 });
    const next = await fixture.snapshot();
    const diagnostic = await stage(fixture.admit(next));
    if (diagnostic === null) throw new Error("Expected a verified stale observation");
    expect(diagnostic.batch.base_commit).toBe(moved);
    expect(diagnostic.batch.operations).toHaveLength(1);
    const { stored } = await receiptAt(next, diagnostic);
    expect(stored.row).toMatchObject({
      status: "corpus_changed", input_coverage: "read", observed_items: 1, rows_before: null, rows_after: null,
      new_rows: null, evicted_rows: null, newest_captured_at: null, stored_bytes: null, rotation_month: null,
      capacity_rows: null, monthly_refresh_percent: null, month_target_rows: null, month_replaced_after: null,
    });
    const required = await fixture.prepareRequired(next);
    expect(required.operations).toMatchObject([{ path: digestPath, sha256: hashBytes(Buffer.from("Identical primary digest\n")) }]);
    expect((await fixture.deliver(next, diagnostic)).status).toBe("landed");
    expect(git(fixture.origin, "show", `main:${digestPath}`)).toBe("Identical primary digest");
    expect(git(fixture.origin, "rev-parse", `main:${fixture.manifestPath}`))
      .toBe(git(race, "rev-parse", `HEAD:${fixture.manifestPath}`));
  }), gitTestTimeout);

test("retained mode and corrupt corpus bytes cannot change a candidate; retries reject a rewritten handoff", () =>
  withCorpus(async fixture => {
    const { handoff, scratch, prepared } = await fixture.sealAt();
    const stage = createDigestCorpusStager();
    const first = await fixture.snapshot();
    expect(await stage({ ...fixture.admit(first), source: "retained" })).toBeNull();
    const actual = prepared.writeParts[0]!;
    const path = `corpus/${corpusPartPath(actual.sha256)}`;
    await file(scratch, path, Buffer.from(actual.bytes).subarray(0, actual.bytes.length - 1));
    expect(await stage(fixture.admit(first))).toBeNull();
    await file(scratch, path, actual.bytes);
    await file(fixture.repo, CORPUS_HANDOFF_PATH, `${JSON.stringify(handoff, null, 2)}\n`);
    const next = await fixture.snapshot();
    expect(await stage(fixture.admit(next))).toBeNull();
    const required = await fixture.prepareRequired(next);
    expect(required.operations).toMatchObject([{ path: digestPath, sha256: hashBytes(Buffer.from("Identical primary digest\n")) }]);
    expect(git(fixture.origin, "show", `main:${fixture.manifestPath}`)).toBe(fixture.baselineManifest);
    expect(git(fixture.origin, "ls-tree", "main", "--", `state/raw/${CORPUS_LEDGER}`)).toBe("");
  }), gitTestTimeout);

test("a valid prior attempt in raw or compact history suppresses the entire optional group", () =>
  withCorpus(async fixture => {
    await fixture.sealAt();
    const first = await fixture.snapshot();
    const stage = createDigestCorpusStager();
    const valid = await stage(fixture.admit(first));
    if (valid === null) throw new Error("Expected corpus receipt to seed history");
    const { stored, receipt, path } = await receiptAt(first, valid);
    const race = fixture.openRacer();
    await file(race, receipt.path, await readFile(path));
    fixture.advance(receipt.path);
    expect(await stage(fixture.admit(await fixture.snapshot()))).toBeNull();

    await rm(join(race, ...receipt.path.split("/")));
    const packed = await persistLedger({
      ledger: CORPUS_LEDGER, rowContract: corpusReceiptContract, rows: [stored], registryEntry: registration,
      outputRoot: join(race, "state"), ledgerSettings, writerContext: fixture.writer,
      period: { tier: "compact", period: "daily", covers: day, builtFrom: 1 },
    });
    const filePath = packed.files[0];
    if (filePath === undefined) throw new Error("Expected a packed corpus receipt");
    const local = join(race, "state", ...filePath.path.split("/"));
    const bytes = (await stat(local)).size;
    const file_sha256 = hashBytes(await readFile(local));
    for (const period of ["daily", "monthly", "yearly"] as const) {
      await file(race, `state/compact/${CORPUS_LEDGER}/index/${period}.json`, JSON.stringify(CompactIndexSchema.parse({
        version: COMPACT_INDEX_VERSION, ledger: CORPUS_LEDGER, period,
        entries: period === "daily" ? [{ covers: day, rows: 1, bytes, file_sha256 }] : [], coverage: [],
      })));
    }
    fixture.advance(receipt.path, `state/compact/${CORPUS_LEDGER}`);
    expect(await stage(fixture.admit(await fixture.snapshot()))).toBeNull();
  }), gitTestTimeout);

test("a valid seal from a closed UTC month reports unknown readings without staging corpus changes", () =>
  withCorpus(async fixture => {
    const closedDay = `${previousMonth}-03`;
    await fixture.sealAt(closedDay);
    const snapshot = await fixture.snapshot();
    const staged = await createDigestCorpusStager()(fixture.admit(snapshot));
    if (staged === null) throw new Error("Expected the closed-month diagnostic");
    expect(staged.batch.operations).toHaveLength(1);
    const { stored } = await receiptAt(snapshot, staged, closedDay);
    expect(stored.row).toMatchObject({ status: "corpus_changed", date: closedDay, digest_date: day,
      rows_before: null, month_target_rows: null });
  }), gitTestTimeout);
