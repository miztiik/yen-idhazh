/** Does one add-only Work evidence landing keep sibling shards safe, repeat safely and never throw for evidence? */
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { PushRetrySchema } from "@idhazh/data-delivery";
import { landWorkEvidence } from "../src/land-work-evidence";
import type { WorkReceiptArchives } from "../src/admit-work-receipts";
import { healthFileId, healthRows, sealedShard, WORK_DAY, WORK_RUN } from "./sealed-work-receipts";

type Fixture = { root: string; remote: string; seed: string; revision: string };

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const onRemote = (fixture: Fixture, ...args: string[]) => git(fixture.remote, "--git-dir", fixture.remote, ...args);
const healthPath = (shard: number) => `state/raw/item-health/2026/12/21/${healthFileId(shard)}.parquet`;
const tracePath = (shard: number) => `state/traces/2026/12/21/2026-12-21-123-1-work-0${shard}.jsonl`;
const relative = (path: string) => path.slice("state/".length);
const retry = PushRetrySchema.parse({
  deadline_seconds: { default: 30, work: 60 }, base_step_seconds: 0.01, ceiling_seconds: 0.02, ceiling_after: 1,
});

async function withSeededRepository(run: (fixture: Fixture) => Promise<void>) {
  const root = await mkdtemp(join(process.cwd(), "work-evidence-landing-"));
  const remote = join(root, "origin.git");
  const seed = join(root, "seed");
  try {
    git(root, "init", "--bare", "--initial-branch=main", remote);
    git(root, "init", "--initial-branch=main", seed);
    git(seed, "config", "user.name", "Landing test");
    git(seed, "config", "user.email", "landing@example.test");
    await mkdir(join(seed, "config"));
    for (const name of ["ledgers.json", "data-delivery.json"]) {
      await writeFile(join(seed, "config", name), await Bun.file(new URL(`../../../config/${name}`, import.meta.url)).text());
    }
    git(seed, "add", "--", "config/ledgers.json", "config/data-delivery.json");
    git(seed, "commit", "-m", "seed");
    git(seed, "remote", "add", "origin", remote);
    git(seed, "push", "-u", "origin", "main");
    await run({ root, remote, seed, revision: git(seed, "rev-parse", "HEAD") });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const land = (
  fixture: Fixture, receipts: WorkReceiptArchives, options: { executionRevision?: string; land?: boolean } = {},
) => landWorkEvidence({
  repository: fixture.seed, executionRevision: options.executionRevision ?? fixture.revision,
  scratchParent: join(fixture.root, "scratch"),
  control: { deadline: performance.now() + 240_000, signal: new AbortController().signal },
  limits: { maxFiles: 64, maxFileBytes: 1024 * 1024, maxTotalBytes: 8 * 1024 * 1024 },
  retry, intake: { maxExpandedBytes: 1024 * 1024, maxFileBytes: 64 * 1024, maxMembers: 64 },
  evidence: { receipts, run: { ...WORK_RUN, date: WORK_DAY }, revision: fixture.revision },
  land: options.land ?? true,
});

const shards = async (fixture: Fixture, numbers: number[]): Promise<WorkReceiptArchives> => ({
  archives: new Map(await Promise.all(numbers.map(async shard => [
    shard, await sealedShard({ shard, revision: fixture.revision }),
  ] as const))),
  unavailable: false,
});

test("no receipts is none, and receipts that could not be fetched are not-landed", async () => {
  const unused: Fixture = { root: "unused", remote: "unused", seed: "unused", revision: "a".repeat(40) };
  expect(await land(unused, { archives: new Map(), unavailable: false })).toEqual({
    outcome: "none", landed: {}, files: [], refused: [],
  });
  expect(await land(unused, { archives: new Map(), unavailable: true })).toEqual({
    outcome: "not-landed", landed: {}, files: [], refused: [],
  });
});

test("every admitted shard lands as one commit and a repeat finds it already on main", async () => {
  await withSeededRepository(async fixture => {
    const receipts = await shards(fixture, [0, 1]);
    const first = await land(fixture, receipts);
    expect(first.outcome).toBe("landed");
    expect(first.landed).toEqual({
      [relative(healthPath(0))]: healthRows(0).length, [relative(healthPath(1))]: healthRows(1).length,
      [relative(tracePath(0))]: "trace lines of shard 0".length, [relative(tracePath(1))]: "trace lines of shard 1".length,
    });
    expect(onRemote(fixture, "rev-list", "--count", `${fixture.revision}..main`)).toBe("1");
    expect(onRemote(fixture, "show", `main:${healthPath(1)}`)).toBe(healthRows(1));
    expect((await land(fixture, receipts)).outcome).toBe("landed");
    expect(onRemote(fixture, "rev-list", "--count", `${fixture.revision}..main`)).toBe("1");
  });
}, 300_000);

test("a path already on main with other bytes refuses only its shard", async () => {
  await withSeededRepository(async fixture => {
    const other = join(fixture.root, "other");
    git(fixture.root, "clone", "--quiet", fixture.remote, other);
    git(other, "config", "user.name", "Landing test");
    git(other, "config", "user.email", "landing@example.test");
    await mkdir(join(other, ...healthPath(1).split("/").slice(0, -1)), { recursive: true });
    await writeFile(join(other, ...healthPath(1).split("/")), "bytes another writer filed first");
    git(other, "add", "--", healthPath(1));
    git(other, "commit", "-m", "file the conflicting path");
    git(other, "push", "origin", "main");

    const result = await land(fixture, await shards(fixture, [0, 1]));
    expect(result.outcome).toBe("refused");
    expect(result.refused).toEqual([1]);
    expect(Object.keys(result.landed).sort()).toEqual([relative(healthPath(0)), relative(tracePath(0))].sort());
    expect(result.files.map(file => file.path).sort()).toEqual([healthPath(0), tracePath(0)].sort());
    expect(onRemote(fixture, "show", `main:${healthPath(0)}`)).toBe(healthRows(0));
    expect(() => onRemote(fixture, "cat-file", "-e", `main:${tracePath(1)}`)).toThrow();
  });
}, 300_000);

test("an origin that cannot be reached leaves the evidence not-landed instead of throwing", async () => {
  await withSeededRepository(async fixture => {
    git(fixture.seed, "remote", "set-url", "origin", join(fixture.root, "missing.git"));
    const result = await land(fixture, await shards(fixture, [0]));
    expect(result).toMatchObject({ outcome: "not-landed", landed: {}, refused: [] });
    expect(result.files.map(file => file.path).sort()).toEqual([healthPath(0), tracePath(0)].sort());
  });
}, 300_000);

test("a Work run's commit that is not the checkout is the baseline, and config comes from the checkout", async () => {
  await withSeededRepository(async fixture => {
    await writeFile(join(fixture.seed, "later.txt"), "a commit after the Work run");
    git(fixture.seed, "add", "--", "later.txt");
    git(fixture.seed, "commit", "-m", "later work");
    git(fixture.seed, "push", "origin", "main");
    const checkout = git(fixture.seed, "rev-parse", "HEAD");

    const result = await land(fixture, await shards(fixture, [0]), { executionRevision: checkout });
    expect(result.outcome).toBe("landed");
    expect(onRemote(fixture, "rev-list", "--count", `${checkout}..main`)).toBe("1");
    expect(onRemote(fixture, "show", `main:${healthPath(0)}`)).toBe(healthRows(0));
  });
}, 300_000);

test("a check admits and reports a refused shard but pushes nothing", async () => {
  await withSeededRepository(async fixture => {
    const tampered = await sealedShard({
      shard: 1, revision: fixture.revision,
      change: ({ members }) => { members[`${healthFileId(1)}.parquet`] = "tampered"; },
    });
    const receipts = await shards(fixture, [0]);
    const result = await land(fixture, { ...receipts, archives: new Map([...receipts.archives, [1, tampered]]) }, { land: false });
    expect(result).toMatchObject({ outcome: "refused", landed: {}, refused: [1] });
    expect(result.files.map(file => file.path).sort()).toEqual([healthPath(0), tracePath(0)].sort());
    expect(onRemote(fixture, "rev-list", "--count", `${fixture.revision}..main`)).toBe("0");
  });
}, 300_000);
