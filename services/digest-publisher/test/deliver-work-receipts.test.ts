/** Which real Git race preserves concurrent Work state entries? */
import { createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { PublicationInventoryDefaults } from "@idhazh/common-contracts/schemas/publication-inventory";
import { serializeRecordsJson } from "@idhazh/common-contracts/records-json";
import { WriterIdentitySchema } from "@idhazh/common-contracts/schemas/envelope";
import { deliverWorkReceipts } from "../src/deliver-work-receipts";
import { upsertPublicationStateEntries } from "../src/upsert-publication-state-entries";

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function hash(bytes: string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function deliverInWorker(input: Record<string, unknown>) {
  const moduleUrl = new URL("../src/deliver-work-receipts.ts", import.meta.url).href;
  const script = [
    `const { deliverWorkReceipts } = await import(${JSON.stringify(moduleUrl)});`,
    "const input = JSON.parse(await Bun.stdin.text());",
    "const result = await deliverWorkReceipts({ ...input, control: { deadline: performance.now() + 90000 } });",
    "console.log(JSON.stringify(result));",
  ].join("\n");
  const child = spawn(process.execPath, ["-e", script], {
    cwd: process.cwd(),
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => { stdout += chunk; });
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => { stderr += chunk; });
  child.stdin.end(JSON.stringify(input));
  return new Promise<{ status: string; baseMoves: number }>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", code => {
      if (code !== 0) reject(new Error(`Worker delivery failed (${code}): ${stderr}`));
      else {
        try {
          resolve(JSON.parse(stdout.trim()) as { status: string; baseMoves: number });
        } catch (error) {
          reject(new Error(`Worker delivery returned invalid output: ${stdout}`, { cause: error }));
        }
      }
    });
  });
}

async function write(root: string, path: string, content: string): Promise<void> {
  const target = join(root, ...path.split("/"));
  await mkdir(join(target, ".."), { recursive: true });
  await writeFile(target, content, { flag: "wx" });
}

test("two workers race to add state entries while inventory updates preserve unrelated entries", async () => {
  const root = await mkdtemp(join(process.cwd(), "work-publication-race-"));
  const remote = join(root, "origin.git");
  const seed = join(root, "seed");
  const workerA = join(root, "worker-a");
  const workerB = join(root, "worker-b");
  try {
    git(root, "init", "--bare", "--initial-branch=main", remote);
    git(root, "init", "--initial-branch=main", seed);
    git(seed, "config", "user.name", "Publisher race test");
    git(seed, "config", "user.email", "publisher-race@example.test");
    await write(seed, "frontend/public/assist/index/base.json", "base-public");
    await write(seed, "state/raw/unrelated.parquet", "unrelated-state");
    const inventory = upsertPublicationStateEntries(serializeRecordsJson({
      ...PublicationInventoryDefaults,
      entries: [
        { root: "public", path: "assist/index/base.json", bytes: "base-public".length, items: 0 },
        { root: "state", path: "raw/unrelated.parquet", bytes: "unrelated-state".length, items: 0 },
      ],
      total_bytes: "base-public".length,
      total_items: 0,
    }, new Set(["changelog", "entries"])), {});
    await writeFile(join(seed, "frontend/public/publication.json"), inventory);
    git(seed, "add", "--", "frontend/public/assist/index/base.json", "frontend/public/publication.json", "state/raw/unrelated.parquet");
    git(seed, "commit", "-m", "seed");
    git(seed, "remote", "add", "origin", remote);
    git(seed, "push", "-u", "origin", "main");
    git(root, "clone", "--quiet", remote, workerA);
    git(root, "clone", "--quiet", remote, workerB);

    const makeReceipts = async (repo: string, writer: string) => {
      const identity = WriterIdentitySchema.parse({
        run_id: `2026-12-19-${writer === "worker-a" ? "101" : "102"}`,
        attempt: 1,
        job: "work",
        pipeline_name: "digest",
        task_name: "work",
        shard: 0,
        producer: "utilities.digest_publish",
        git_sha: git(repo, "rev-parse", "HEAD"),
      });
      const scopes = [
        { name: "record", paths: ["state/raw/record"], writer: identity },
        { name: "telemetry", paths: ["state/raw/telemetry"], writer: { ...identity, job: null, producer: "host-probes" } },
        { name: "other", paths: ["state/raw/other"], writer: { ...identity, job: "runner", producer: "telemetry.silicon" } },
      ];
      const files = [];
      for (const scope of scopes) {
        const sourcePath = `raw/${scope.name}/${writer}.parquet`;
        const targetPath = `${scope.paths[0]}/${writer}.parquet`;
        const content = `${writer}-${scope.name}-completed-bytes`;
        await write(join(repo, "state"), sourcePath, content);
        files.push({
          sourcePath, targetPath, fileSha256: hash(content), scope: scope.name,
          writer: scope.writer, date: "2026-12-19", shard: 0,
        });
      }
      return { receipts: files, scopes, job: identity };
    };
    const workerInputA = await makeReceipts(workerA, "worker-a");
    const workerInputB = await makeReceipts(workerB, "worker-b");
    const common = {
      repository: workerA,
      scratchParent: root,
      control: { deadline: performance.now() + 120_000 },
      limits: { maxFiles: 20, maxFileBytes: 64 * 1024, maxTotalBytes: 256 * 1024 },
      committer: { name: "Publisher race test", email: "publisher-race@example.test" },
      message: "publish completed Work files",
      retry: {
        deadline_seconds: { default: 10, work: 90 },
        base_step_seconds: 0.01, ceiling_seconds: 0.02, ceiling_after: 1,
      },
      date: "2026-12-19",
    };
    const adapterA = { ...common, sourceRoot: join(workerA, "state"), ...workerInputA };
    await expect(deliverWorkReceipts({
      ...adapterA,
      receipts: [{ ...workerInputA.receipts[0]!, writer: workerInputA.scopes[1]!.writer }],
    })).rejects.toThrow("outside one independent write scope");
    await expect(deliverWorkReceipts({
      ...adapterA,
      scopes: workerInputA.scopes.map(scope => scope.name === "telemetry"
        ? { ...scope, writer: { ...scope.writer, run_id: "2026-12-19-999" } } : scope),
    })).rejects.toThrow("disagrees with trusted job identity");
    for (const change of [
      { attempt: 2 },
      { git_sha: "a".repeat(40) },
      { shard: 1 },
    ]) {
      await expect(deliverWorkReceipts({
        ...adapterA,
        scopes: workerInputA.scopes.map(scope => scope.name === "telemetry"
          ? { ...scope, writer: { ...scope.writer, ...change } } : scope),
      })).rejects.toThrow("disagrees with trusted job identity");
    }
    await expect(deliverWorkReceipts({
      ...adapterA,
      receipts: [{ ...workerInputA.receipts[0]!, fileSha256: "a".repeat(64) }],
    })).rejects.toThrow("bytes disagree with their SHA-256");
    await expect(deliverWorkReceipts({
      ...adapterA,
      receipts: [{ ...workerInputA.receipts[0]!, date: "2026-12-18" }],
    })).rejects.toThrow("date or shard disagrees");
    const deliverA = deliverInWorker({
      ...adapterA,
    });
    const deliverB = deliverInWorker({
      ...common, repository: workerB, sourceRoot: join(workerB, "state"), ...workerInputB,
    });
    const results = await Promise.all([deliverA, deliverB]);

    expect(results.map(result => result.baseMoves).sort()).toEqual([0, 1]);
    const landed = git(remote, "--git-dir", remote, "rev-parse", "main");
    const publishedInventory = JSON.parse(git(remote, "--git-dir", remote, "show", "main:frontend/public/publication.json")) as {
      dates: string[];
      entries: { root: string; path: string; bytes: number; items: number }[];
      total_bytes: number;
      total_items: number;
    };
    expect(publishedInventory.dates).toEqual([]);
    expect(publishedInventory.total_bytes).toBe("base-public".length);
    expect(publishedInventory.total_items).toBe(0);
    expect(publishedInventory.entries.filter(entry => entry.root === "public")).toEqual([
      { root: "public", path: "assist/index/base.json", bytes: "base-public".length, items: 0 },
    ]);
    expect(publishedInventory.entries.filter(entry => entry.root === "state").map(entry => entry.path)).toEqual([
      "raw/other/worker-a.parquet",
      "raw/other/worker-b.parquet",
      "raw/record/worker-a.parquet",
      "raw/record/worker-b.parquet",
      "raw/telemetry/worker-a.parquet",
      "raw/telemetry/worker-b.parquet",
      "raw/unrelated.parquet",
    ]);
    expect(publishedInventory.entries.filter(entry => entry.root === "state")
      .find(entry => entry.path === "raw/unrelated.parquet")?.bytes).toBe("unrelated-state".length);
    for (const [writer, scope] of [
      ["worker-a", "record"], ["worker-a", "telemetry"], ["worker-a", "other"],
      ["worker-b", "record"], ["worker-b", "telemetry"], ["worker-b", "other"],
    ]) {
      expect(git(remote, "--git-dir", remote, "show", `main:state/raw/${scope}/${writer}.parquet`))
        .toBe(`${writer}-${scope}-completed-bytes`);
      expect(publishedInventory.entries.find(
        entry => entry.root === "state" && entry.path === `raw/${scope}/${writer}.parquet`,
      )?.bytes).toBe(`${writer}-${scope}-completed-bytes`.length);
    }
    expect(landed).toMatch(/^[a-f0-9]{40,64}$/);

    const collisionBytes = "different immutable bytes";
    await write(join(workerA, "state"), "raw/record/collision.parquet", collisionBytes);
    await expect(deliverInWorker({
      ...adapterA,
      receipts: [{
        ...workerInputA.receipts[0]!,
        sourcePath: "raw/record/collision.parquet",
        targetPath: "state/raw/record/worker-a.parquet",
        fileSha256: hash(collisionBytes),
      }],
    })).rejects.toThrow("Immutable target already exists");

    const hookFile = join(workerA, ".git", "hooks", "pre-push");
    const entered = join(root, "push-entered");
    const release = join(root, "push-release");
    const shellPath = (path: string) => `'${path.replaceAll("\\", "/").replaceAll("'", "'\\''")}'`;
    await writeFile(hookFile, [
      "#!/bin/sh", "set -eu",
      `touch ${shellPath(entered)}`,
      `while test ! -f ${shellPath(release)}; do sleep 0.1; done`,
      "",
    ].join("\n"), { mode: 0o755 });
    const controller = new AbortController();
    const delivery = deliverWorkReceipts({
      ...adapterA,
      control: { deadline: performance.now() + 90_000, signal: controller.signal },
      receipts: [{
        ...workerInputA.receipts[0]!,
        sourcePath: "raw/record/collision.parquet",
        targetPath: "state/raw/record/cancelled.parquet",
        fileSha256: hash(collisionBytes),
      }],
    });
    try {
      const deadline = performance.now() + 60_000;
      while (!await Bun.file(entered).exists() && performance.now() < deadline) await Bun.sleep(50);
      expect(await Bun.file(entered).exists()).toBe(true);
      controller.abort();
      await expect(delivery).rejects.toMatchObject({
        code: "unconfirmed", pushCount: 1, candidateCommit: expect.stringMatching(/^[a-f0-9]{40,64}$/),
      });
      expect(git(remote, "--git-dir", remote, "rev-parse", "main")).toBe(landed);
    } finally {
      controller.abort();
      await writeFile(release, "release\n");
      await delivery.catch(() => {});
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);
