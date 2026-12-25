/** Does the trial collector land only what this dispatch's shards recorded, each under its test case? */
import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { deriveDigestItemId, deriveUrlKey } from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { ITEM_HEALTH_ROW_VERSION, ItemHealthRowSchema } from "@idhazh/common-contracts/schemas/item-health-row";
import { persistLedger } from "@idhazh/ledger-file-writer";
import { deriveWorkReceipt, digestTracePaths, recordLedgerWriter, registration, workShardWriter } from "../../digest-publisher/src/derive-work-receipt-scopes";
import { landDigestTrialShards } from "../../digest-publisher/src/land-digest-trial-shards";
import { listSealedTrialShards } from "../scripts/land-digest-trial-evidence";
import { SEALED_RECEIPTS_DIRECTORY } from "../scripts/record-work-shard-evidence";
import { DigestTrialPolicySchema } from "../src/read-digest-trial-policy";
import { stageWorkReceiptsArchive } from "../src/stage-work-receipts-archive";

const project = resolve(import.meta.dir, "..", "..", "..");
const catalog = parseLedgerCatalog(await Bun.file(join(project, "config", "ledgers.json")).json());
const ledgerSettings = { format: "parquet" as const, compression_raw: "snappy" as const, compression_compact: "snappy" as const };
const date = "2026-12-25";
const run = { runId: `${date}-4101`, attempt: 1, date };
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** Records one item-health row and one trace line, then seals them the way a Work shard does. */
async function sealShard(input: {
  root: string; testCase: string; revision: string; recordedBy?: string; trace?: string;
}) {
  const work = workShardWriter({ ...run, revision: input.revision, shard: 0 });
  const scratch = join(input.root, "scratch", input.testCase);
  const roots = { state: join(scratch, "state"), performance: join(scratch, "performance") };
  const url = `https://example.test/${input.testCase}`;
  const row = ItemHealthRowSchema.parse({
    date, run_id: run.runId, item_id: deriveDigestItemId(deriveUrlKey(url)), url_key: deriveUrlKey(url),
    canonical_url: url, source_id: "feed-a", vertical: null, stage: "publish", outcome: "ok",
    machine_shard: 0, machine_job: "work",
  });
  const recorded = await persistLedger({
    ledger: "item-health", rowContract: { schema: ItemHealthRowSchema, schemaVersion: ITEM_HEALTH_ROW_VERSION },
    outputRoot: roots.state, registryEntry: registration(catalog, "item-health"), ledgerSettings,
    writerContext: { ...recordLedgerWriter(work), run_id: input.recordedBy ?? run.runId },
    period: { tier: "raw", covers: date }, rows: [row],
  });
  if (recorded.status !== "written") throw new Error("The test row was not written");
  const tracePath = join(roots.performance, ...digestTracePaths(work).source_path.split("/"));
  await mkdir(dirname(tracePath), { recursive: true });
  await writeFile(tracePath, input.trace ?? `{"name":"analyze"}\n`);
  const receipts = await Promise.all([
    { scope: "item-health", fileId: recorded.files[0]!.file_id },
    { scope: "traces", fileId: null },
  ].map(async entry => {
    const derived = deriveWorkReceipt({ catalog, date, writer: work, entry });
    const [name, ...below] = derived.receipt.sourcePath.split("/");
    const bytes = await readFile(join(roots[name as keyof typeof roots], ...below));
    return { ...derived.receipt, fileSha256: createHash("sha256").update(bytes).digest("hex") };
  }));
  const directory = join(input.root, "receipts", input.testCase, "0", SEALED_RECEIPTS_DIRECTORY);
  await mkdir(dirname(directory), { recursive: true });
  await stageWorkReceiptsArchive({ catalog, date, writer: work, roots, directory, receipts });
  return { directory, ledgerMember: basename(receipts[0]!.targetPath), target: receipts[0]!.targetPath };
}

const policy = (ids: string[]) => DigestTrialPolicySchema.parse({
  version: "2026-09-29", articles_a_dispatch: 1,
  candidates: Array.from({ length: 20 }, (_unused, index) => ({
    url: `https://example.com/page-${index}`, source_id: `feed-${index}`, title: `Page ${index}`,
  })),
  test_cases: ids.map(id => ({ id, enabled: true })),
});

test("each good shard lands under its case and every other shard is refused alone", async () => {
  const root = await mkdtemp(join(tmpdir(), "digest-trial-landing-"));
  const remote = join(root, "origin.git");
  const seed = join(root, "seed");
  try {
    git(root, "init", "--quiet", "--bare", "--initial-branch=main", remote);
    git(root, "init", "--quiet", "--initial-branch=main", seed);
    git(seed, "config", "user.name", "Landing test");
    git(seed, "config", "user.email", "landing@example.test");
    await mkdir(join(seed, "config"));
    for (const name of ["ledgers.json", "data-delivery.json", "push-retry.json"]) {
      await writeFile(join(seed, "config", name), await Bun.file(join(project, "config", name)).text());
    }
    git(seed, "add", "--", "config/ledgers.json", "config/data-delivery.json", "config/push-retry.json");
    git(seed, "commit", "--quiet", "-m", "seed");
    git(seed, "remote", "add", "origin", remote);
    git(seed, "push", "--quiet", "-u", "origin", "main");
    const revision = git(seed, "rev-parse", "HEAD");

    const good = await sealShard({ root, testCase: "good", revision });
    await sealShard({ root, testCase: "foreign", revision, recordedBy: `${date}-9999` });
    const tampered = await sealShard({ root, testCase: "tampered", revision });
    await appendFile(join(tampered.directory, tampered.ledgerMember), "x");
    await sealShard({ root, testCase: "bad-trace", revision, trace: "[1]\n" });
    const cases = policy(["good", "foreign", "tampered", "bad-trace", "sealed-nothing"]);

    const result = await landDigestTrialShards({
      repository: seed, revision, run, sealed: listSealedTrialShards(cases, join(root, "receipts")),
      scratchParent: join(root, "landing"),
    });

    const rooted = good.target.replace("state/raw/", "state/raw/pipeline-tests/good/");
    const trace = `state/raw/traces/pipeline-tests/good/2026/12/25/${run.runId}-1-work-00.jsonl`;
    expect(result).toMatchObject({ status: "landed", ok: false, refused: ["foreign/0", "tampered/0", "bad-trace/0"] });
    expect(result.landed.sort()).toEqual([rooted, trace].sort());
    expect(git(remote, "--git-dir", remote, "diff", "--name-only", revision, "main").split("\n").sort())
      .toEqual([rooted, trace].sort());
    expect(git(remote, "--git-dir", remote, "rev-parse", `main:${rooted}`))
      .toBe(git(seed, "hash-object", join(good.directory, good.ledgerMember)));
  } finally { await rm(root, { recursive: true, force: true }); }
}, 300_000);

test("a dispatch whose shards sealed nothing lands nothing and succeeds", async () => {
  const root = await mkdtemp(join(tmpdir(), "digest-trial-nothing-"));
  try {
    const result = await landDigestTrialShards({
      repository: project, revision: "a".repeat(40), run,
      sealed: listSealedTrialShards(policy(["good"]), join(root, "receipts")), scratchParent: join(root, "landing"),
    });
    expect(result).toEqual({ status: "nothing-sealed", ok: true, landed: [], refused: [] });
  } finally { await rm(root, { recursive: true, force: true }); }
});
