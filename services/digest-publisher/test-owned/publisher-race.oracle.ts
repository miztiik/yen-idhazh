/** Do retry and retained recovery preserve the verified publication base? */
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { chmod, lstat, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { expect, test } from "bun:test";
import {
  COMPACT_INDEX_VERSION, CompactIndexSchema, createRootContext, StoryClustersRowContract,
} from "@idhazh/common-contracts";
import {
  PublicationInventoryDefaults, PublicationInventorySchema,
} from "@idhazh/common-contracts/schemas/publication-inventory";
import { RunManifestSchema } from "@idhazh/common-contracts/schemas/run-manifest";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { ZipFile } from "yazl";
import { persistLedger } from "../../../packages/ledger-file-writer/src/index";
import { readLedgerFile } from "../../../packages/ledger-file-writer/src/read-ledger-file";
import { plannerRecordings } from "../../../packages/ledger-file-writer/test/planner-recordings";
import { admitDigestInput } from "../../../backend/digest-publication/src/admit-digest-input";
import {
  AT, DATE, pipelineInputs, selectedArticle, selection, shard, workerPayloads,
} from "../../../backend/digest-publication/test/read-worker-fixtures";
import { collectPublisherPerformance } from "../src/collect-publisher-performance";
import { PublishDigestReceiptSchema } from "../src/declare-publisher-contracts";
import { executeAdmittedPublisher } from "../src/execute-publisher-command";
import { preparePublisherStartup } from "../src/prepare-publisher-startup";
import { loadDigestPublisherSettings } from "../src/read-digest-publisher-settings";
import { admitRestoredDigestInputs, admitRetainedInventory, restoreDigestInputs } from "../src/restore-digest-inputs";

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, env: { ...process.env }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function blob(cwd: string, revision: string, path: string): Buffer {
  return execFileSync("git", ["show", `${revision}:${path}`], { cwd, stdio: ["ignore", "pipe", "pipe"] });
}

async function waitForFile(path: string, signal: AbortSignal) {
  while (true) {
    signal.throwIfAborted();
    try { await readFile(path); return; }
    catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    }
    await sleep(100, undefined, { signal });
  }
}

async function zipMembers(members: readonly { name: string; bytes: Uint8Array }[]) {
  const zip = new ZipFile();
  const chunks: Buffer[] = [];
  zip.outputStream.on("data", chunk => chunks.push(Buffer.from(chunk)));
  const done = new Promise<Buffer>((resolveDone, reject) => {
    zip.outputStream.once("end", () => resolveDone(Buffer.concat(chunks)));
    zip.outputStream.once("error", reject);
  });
  for (const member of members) zip.addBuffer(Buffer.from(member.bytes), member.name);
  zip.end();
  return done;
}

async function exercisePublisher(mode: "race" | "retained") {
  const root = resolve(import.meta.dir, "../../..");
  if (process.env.PUBLISHER_ORACLE_CHECKOUT === undefined
    || resolve(process.env.PUBLISHER_ORACLE_CHECKOUT) !== root) {
    throw new Error("PUBLISHER_ORACLE_CHECKOUT must name this disposable checkout");
  }
  const dotGit = join(root, ".git");
  if (!(await lstat(dotGit)).isDirectory()
    || await realpath(dotGit) !== await realpath(git(root, "rev-parse", "--path-format=absolute", "--git-common-dir"))) {
    throw new Error("Publisher oracle requires an independent disposable Git checkout");
  }
  if (git(root, "status", "--porcelain", "--untracked-files=no") !== "") {
    throw new Error("The disposable oracle checkout has tracked changes");
  }
  const initialOrigin = git(root, "remote", "get-url", "--all", "origin");
  if (initialOrigin.includes("\n") || git(root, "remote", "get-url", "--push", "--all", "origin") !== initialOrigin) {
    throw new Error("Oracle checkout must have one matching fetch and push origin");
  }
  const revision = git(root, "rev-parse", "HEAD");
  const now = new Date().toISOString();
  const day = now.slice(0, 10);
  const when = `${now.slice(0, 19)}Z`;
  const dayPath = `frontend/public/digest/${day.replaceAll("-", "/")}/digest.json`;
  const privateParent = join(root, "backend", "var");
  await mkdir(privateParent, { recursive: true });
  const scratch = await mkdtemp(join(privateParent, "publisher-race-"));
  const bare = join(scratch, "winner.git");
  const raceBare = join(scratch, "race.git");
  const entered = join(scratch, "entered");
  const release = join(scratch, "release");
  const oldConfig = process.env.GIT_CONFIG_GLOBAL;
  const oldNoSystem = process.env.GIT_CONFIG_NOSYSTEM;
  const controller = new AbortController();
  let loser: Promise<Awaited<ReturnType<typeof executeAdmittedPublisher>>> | undefined;
  try {
    git(scratch, "init", "--bare", "--initial-branch=main", bare);
    const objects = git(root, "rev-parse", "--path-format=absolute", "--git-path", "objects");
    await writeFile(join(bare, "objects", "info", "alternates"), `${objects.replaceAll("\\", "/")}\n`);
    const seedEnv = {
      ...process.env, GIT_INDEX_FILE: join(scratch, "seed.index"),
      GIT_AUTHOR_NAME: "Publisher test", GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Publisher test", GIT_COMMITTER_EMAIL: "test@example.com",
    };
    const seedGit = (...args: string[]) => execFileSync("git", ["--git-dir", bare, "--work-tree", scratch, ...args], {
      cwd: scratch, env: seedEnv, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    }).trim();
    const inventory = PublicationInventorySchema.parse(PublicationInventoryDefaults);
    const inventoryFile = join(scratch, "publication.json");
    await writeFile(inventoryFile, JSON.stringify(inventory));
    const inventoryBlob = seedGit("hash-object", "-w", inventoryFile);
    const state = join(scratch, "seed-state");
    const fixture = plannerRecordings(day).find(recording => recording.name === "selected-articles");
    if (fixture === undefined) throw new Error("Selected-articles recording is missing");
    const registration = {
      name: fixture.name, family: "feed-ingest-plan", prefix: ["feed-ingest-plan", fixture.name],
      grain: "raw-and-compact" as const, lifecycle_status: "active" as const,
    };
    const packed = await persistLedger({
      ledger: fixture.name, rowContract: fixture.contract, rows: [fixture.row], registryEntry: registration,
      outputRoot: state, ledgerSettings: {
        format: "parquet", compression_raw: "snappy", compression_compact: "zstd",
      },
      period: { tier: "compact", period: "daily", covers: day, builtFrom: 1 }, updatedAt: when,
    });
    if (packed.files.length !== 1) throw new Error("Expected one compact planner file");
    const packedPath = packed.files[0]!.path;
    const entries = [{ covers: day, rows: 1, bytes: (await stat(join(state, packedPath))).size }];
    const statePaths = [packedPath];
    for (const period of ["daily", "monthly", "yearly"] as const) {
      const path = `compact/${registration.prefix.join("/")}/index/${period}.json`;
      const target = join(state, ...path.split("/"));
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, JSON.stringify(CompactIndexSchema.parse({
        version: COMPACT_INDEX_VERSION, ledger: fixture.name, period,
        entries: period === "daily" ? entries : [], coverage: [],
      })));
      statePaths.push(path);
    }
    seedGit("read-tree", "--empty");
    seedGit("read-tree", "--prefix=config/", `${revision}:config`);
    seedGit("update-index", "--add", "--cacheinfo", `100644,${inventoryBlob},frontend/public/publication.json`);
    for (const path of statePaths) {
      const blob = seedGit("hash-object", "-w", join(state, ...path.split("/")));
      seedGit("update-index", "--add", "--cacheinfo", `100644,${blob},state/${path}`);
    }
    const seedTree = seedGit("write-tree");
    const seed = seedGit("commit-tree", seedTree, "-p", revision, "-m", "Seed publisher race");
    expect(seedGit("rev-parse", `${seed}:config`)).toBe(seedGit("rev-parse", `${revision}:config`));
    expect(seedGit("ls-tree", "--name-only", seed)).toBe("config\nfrontend\nstate");
    expect(seedGit("ls-tree", "--name-only", `${seed}:frontend`)).toBe("public");
    expect(seedGit("ls-tree", "--name-only", `${seed}:frontend/public`)).toBe("publication.json");
    expect(seedGit("ls-tree", "-r", "--name-only", `${seed}:state`)).toBe([...statePaths].sort().join("\n"));
    expect(JSON.parse(seedGit("show", `${seed}:frontend/public/publication.json`))).toEqual(inventory);
    expect(seedGit("ls-tree", seed, "--", dayPath)).toBe("");
    seedGit("update-ref", "refs/heads/main", seed);
    const config = join(scratch, "gitconfig");
    const switchOrigin = async (target: string) => {
      await writeFile(config, `[url "${pathToFileURL(target).href}"]\n\tinsteadOf = ${initialOrigin}\n`);
      const fetch = git(root, "remote", "get-url", "--all", "origin");
      const push = git(root, "remote", "get-url", "--push", "--all", "origin");
      if (fetch !== pathToFileURL(target).href || push !== fetch) {
        throw new Error(`Git origin is not the local oracle (fetch=${fetch.startsWith("file:")}, push=${push.startsWith("file:")}, equal=${fetch === push})`);
      }
    };
    process.env.GIT_CONFIG_GLOBAL = config;
    process.env.GIT_CONFIG_NOSYSTEM = "1";
    await switchOrigin(bare);
    const quoted = (value: string) => `'${value.replaceAll("\\", "/").replaceAll("'", "'\\''")}'`;
    const signal = controller.signal;
    const startupControl = { deadline: performance.now() + 180_000, signal };
    const settings = await loadDigestPublisherSettings({ repository: root, revision, control: startupControl });
    const server = await loadHonoSettings(root, "digest-publisher");
    const app = JSON.parse(await readFile(join(root, "config", "idhazh.json"), "utf8"));
    const model = JSON.parse(await readFile(join(root, "config", ...app.models_file.split("/")), "utf8")).summarizer;
    const run = Date.now();
    const article = (index: number, worker = 0) => JSON.parse(JSON.stringify(selectedArticle(index, {
      url: `https://example.test/publisher-oracle/${run}/${index}`,
      worker,
    })).replaceAll(AT, when).replaceAll(DATE, day));
    const shared = article(1);
    const fresh = article(2);
    const missing = article(3, 1);
    const prepare = async (id: string, articles: ReturnType<typeof article>[], retained = false) => {
      const workspace = join(scratch, `attempt-${id}`);
      await mkdir(workspace, { recursive: true });
      const relativeWorkspace = relative(root, workspace).replaceAll("\\", "/");
      const currentSelection = {
        ...selection(articles), run_id: `${day}-${id}`, date: day, evaluated_at: when, producer_sha: revision,
      };
      const members = articles.filter(value => value.worker_assignment === 0)
        .flatMap(value => workerPayloads(value, { chart: true }).map(member => ({
        ...member, bytes: Buffer.from(Buffer.from(member.bytes).toString("utf8")
          .replaceAll(`${DATE}-17`, `${day}-${id}`).replaceAll(AT, when)
          .replaceAll(DATE, day).replaceAll(DATE.replaceAll("-", "/"), day.replaceAll("-", "/"))),
      })));
      const inputs = { ...pipelineInputs(), model_sha256: model.sha256, quantisation: model.quantisation };
      members.push({ name: "inputs.json", bytes: Buffer.from(JSON.stringify(inputs)) });
      let admission: ReturnType<typeof admitDigestInput>;
      if (retained) {
        const [selectionArchive, workerArchive] = await Promise.all([
          zipMembers([{ name: "selected-articles.json", bytes: Buffer.from(JSON.stringify(currentSelection)) }]),
          zipMembers(members),
        ]);
        const artifact = (artifactId: number, name: string, bytes: Uint8Array) => ({
          id: artifactId, name, digest: `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
          expired: false, created_at: when, workflow_run: { id: Number(id), head_sha: revision },
        });
        const inventory = admitRetainedInventory(id, {
          id: Number(id), run_attempt: 1, head_sha: revision, path: ".github/workflows/digest.yml",
          status: "completed", conclusion: "success", run_started_at: when,
        }, { total_count: 1, entries: [{ name: "work (0)", conclusion: "success" }] }, {
          total_count: 2, entries: [
            artifact(1, `planner-article-text-${id}-1`, selectionArchive),
            artifact(2, "items-0", workerArchive),
          ],
        });
        const restored = await restoreDigestInputs({
          inventory, archives: new Map([["selection", selectionArchive], ["items-0", workerArchive]]),
          destination: join(workspace, "restored"), maxExpandedBytes: 2_000_000,
          maxFileBytes: 1_000_000, maxMembers: 20, signal,
        });
        admission = admitRestoredDigestInputs(restored);
      } else {
        admission = admitDigestInput({
          source: { runId: id, attempt: 1, revision }, selection: currentSelection,
          dispatchCount: Math.max(1, ...articles.map(value => value.worker_assignment + 1)),
          accountingDate: day, completedShards: [shard(0, members)],
        });
      }
      const prepared = await preparePublisherStartup({
        root, pid: process.pid, control: { deadline: performance.now() + 180_000, signal }, limits: settings.limits,
        startup: {
          group: "digest-publisher", nonce: randomUUID(), server, directory: relativeWorkspace,
          workspace: relativeWorkspace, revision, job: "assemble", runner: "test", writesAllowed: !retained,
          run: {
            run_id: retained ? String(run + 4) : id, attempt: 1,
            started_at: new Date().toISOString(), context: createRootContext(),
          },
        },
      });
      const request = retained
        ? { source: "retained", source_run_id: id, mode: "check-only" } as const
        : { source: "current", mode: "publish" } as const;
      const writer = prepared.authority.authorize(request, admission);
      const control = prepared.authority.startPublication(signal);
      return {
        prepared, request, settings, control: { ...control, signal },
        performance: collectPublisherPerformance(signal), source: { admission, writer },
      };
    };
    if (mode === "retained") {
      const retained = await prepare(String(run + 3), [{ ...article(4), editorial_rank: 1 }], true);
      expect(git(root, "ls-remote", "origin", "refs/heads/main").split(/\s+/)[0]).toBe(seed);
      const checked = await executeAdmittedPublisher(retained);
      expect(checked).toMatchObject({
        status: "checked-only", source_run_id: String(run + 3), source_revision: revision,
        observed_tip: null, items_planned: 1, items_published: 1, items_failed: 0,
      });
      expect(git(root, "ls-remote", "origin", "refs/heads/main").split(/\s+/)[0]).toBe(seed);
      expect([...retained.performance.measurements()].map(([task]) => task)).not.toContain("publish-digest-day");
      const retainedReceipt = JSON.parse(await readFile(join(retained.prepared.directory, "publisher-receipt.json"), "utf8"));
      expect(retainedReceipt.base_commit).toBe(seed);
      expect(retainedReceipt.writes.some((write: { path: string }) => write.path === dayPath)).toBe(true);
      return;
    }
    const readReceipt = async (directory: string) => PublishDigestReceiptSchema.parse(
      JSON.parse(await readFile(join(directory, "publisher-receipt.json"), "utf8")),
    );
    const clusterRowPaths = (receipt: Awaited<ReturnType<typeof readReceipt>>) => {
      const prefix = `state/raw/story-clusters/${day.replaceAll("-", "/")}/`;
      return receipt.writes.filter(write => write.path.startsWith(prefix)).map(write => write.path);
    };
    const readClusterRow = async (commit: string, path: string) => {
      const named = join(scratch, "observed", ...path.split("/"));
      await mkdir(dirname(named), { recursive: true });
      await writeFile(named, blob(root, commit, path));
      const held = await readLedgerFile(named, "story-clusters", StoryClustersRowContract);
      if (held.rows.length !== 1) throw new Error("Expected one stored story cluster row");
      return held.rows[0]!.row;
    };
    const second = await prepare(String(run + 1), [shared]);
    const winner = await executeAdmittedPublisher(second);
    expect(winner.status).toBe("landed");
    if (winner.observed_tip === null) throw new Error("Winner has no confirmed tip");
    const winnerReceipt = await readReceipt(second.prepared.directory);
    expect(winnerReceipt.base_commit).toBe(seed);
    expect(git(root, "--git-dir", bare, "rev-parse", "refs/heads/main")).toBe(winner.observed_tip);
    const fragmentPath = `state/digest-fragments/${day.replaceAll("-", "/")}/${day}-${run + 1}.json`;
    const chartPath = `frontend/public/digest/${day.replaceAll("-", "/")}/${shared.item_id}.json`;
    const winningFragment = blob(root, winner.observed_tip, fragmentPath);
    const winningChart = blob(root, winner.observed_tip, chartPath);
    git(scratch, "init", "--bare", "--initial-branch=main", raceBare);
    await writeFile(join(raceBare, "objects", "info", "alternates"), `${join(bare, "objects").replaceAll("\\", "/")}\n`);
    git(root, "--git-dir", raceBare, "update-ref", "refs/heads/main", seed);
    expect(git(root, "--git-dir", raceBare, "rev-parse", "refs/heads/main")).toBe(seed);
    const hook = join(raceBare, "hooks", "pre-receive");
    await writeFile(hook, [
      "#!/bin/sh",
      `if mkdir ${quoted(join(scratch, "first-push"))} 2>/dev/null; then`,
      `  : > ${quoted(entered)}`,
      `  while [ ! -f ${quoted(release)} ]; do sleep 0.1; done`,
      "fi",
      "exit 0",
      "",
    ].join("\n"));
    await chmod(hook, 0o755);
    await switchOrigin(raceBare);
    const first = await prepare(String(run), [shared, fresh, missing]);
    loser = executeAdmittedPublisher(first);
    const gate = new AbortController();
    const deadline = AbortSignal.timeout(Math.max(1, Math.ceil(first.control.deadline - performance.now())));
    try {
      await Promise.race([
        waitForFile(entered, AbortSignal.any([gate.signal, deadline])),
        loser.then(() => { throw new Error("First candidate finished before its push was held"); }),
      ]);
    } catch (error) {
      if (deadline.aborted && error instanceof Error && error.name === "AbortError") {
        throw new Error("First candidate did not reach the local push within its configured deadline", { cause: error });
      }
      throw error;
    } finally {
      gate.abort();
    }
    const firstReceipt = await readReceipt(first.prepared.directory);
    expect(firstReceipt.base_commit).toBe(seed);
    git(root, "--git-dir", bare, "push", pathToFileURL(raceBare).href, `${winner.observed_tip}:refs/heads/main`);
    expect(git(root, "--git-dir", raceBare, "rev-parse", "refs/heads/main")).toBe(winner.observed_tip);
    await writeFile(release, "");
    const retried = await loser;
    loser = undefined;
    expect(retried).toMatchObject({ status: "landed", items_planned: 3, items_published: 1, items_failed: 1 });
    if (retried.observed_tip === null) throw new Error("Retried candidate has no confirmed tip");
    expect(blob(root, retried.observed_tip, fragmentPath)).toEqual(winningFragment);
    expect(blob(root, retried.observed_tip, chartPath)).toEqual(winningChart);
    const finalReceipt = await readReceipt(first.prepared.directory);
    expect(finalReceipt.base_commit).toBe(winner.observed_tip);
    expect(finalReceipt.base_commit).not.toBe(firstReceipt.base_commit);
    const finalDay = JSON.parse(git(root, "show", `${retried.observed_tip}:${dayPath}`));
    const indexRoot = `frontend/public/assist/index/${day.slice(0, 7)}`;
    const winnerIndex = JSON.parse(blob(root, winner.observed_tip, `${indexRoot}.json`).toString("utf8"));
    const finalIndex = JSON.parse(blob(root, retried.observed_tip, `${indexRoot}.json`).toString("utf8"));
    const winnerVectors = blob(root, winner.observed_tip, `${indexRoot}.bin`);
    const finalVectors = blob(root, retried.observed_tip, `${indexRoot}.bin`);
    const indexedVector = (index: typeof finalIndex, vectors: Buffer, itemId: string) => {
      const entry = index.entries.find((value: { item_id: string }) => value.item_id === itemId);
      if (entry === undefined || !Number.isSafeInteger(entry.vector) || entry.vector < 0) {
        throw new Error("Published item is missing its search vector");
      }
      const bytes = vectors.subarray(entry.vector, entry.vector + index.dimensions);
      if (bytes.length !== index.dimensions) throw new Error("Published search vector is truncated");
      return bytes;
    };
    expect(indexedVector(finalIndex, finalVectors, shared.item_id))
      .toEqual(indexedVector(winnerIndex, winnerVectors, shared.item_id));
    expect(indexedVector(finalIndex, finalVectors, fresh.item_id))
      .toEqual(Buffer.from(finalDay.embeddings.vectors[fresh.item_id], "base64"));
    const runs: string[] = finalDay.runs.map((entry: { run_id: string }) => entry.run_id);
    expect(runs.indexOf(`${day}-${run + 1}`)).toBeLessThan(runs.indexOf(`${day}-${run}`));
    expect(runs).toContain(`${day}-${run + 1}`);
    expect(runs).toContain(`${day}-${run}`);
    const manifestPath = `frontend/public/digest/${day.replaceAll("-", "/")}/run.json`;
    const manifest = RunManifestSchema.parse(JSON.parse(git(root, "show", `${retried.observed_tip}:${manifestPath}`)));
    const winningRun = manifest.runs.find(entry => entry.run_id === `${day}-${run + 1}`);
    const retriedRun = manifest.runs.find(entry => entry.run_id === `${day}-${run}`);
    expect(retriedRun).toMatchObject({ items_planned: 3, items_succeeded: 1, items_failed: 1, items_skipped: 1 });
    if (!winningRun?.completed_at || !retriedRun?.completed_at) throw new Error("Missing candidate completion times");
    const winningClusterPaths = clusterRowPaths(winnerReceipt);
    const settledClusterPaths = clusterRowPaths(finalReceipt);
    // A race may cross midnight UTC. A historical edition cannot advance live story identity.
    expect(winningClusterPaths).toHaveLength(winningRun.completed_at.startsWith(day) ? 1 : 0);
    expect(settledClusterPaths).toHaveLength(retriedRun.completed_at.startsWith(day) ? 1 : 0);
    const [winningPath] = winningClusterPaths;
    const [settledPath] = settledClusterPaths;
    if (winningPath) {
      expect(blob(root, retried.observed_tip, winningPath)).toEqual(blob(root, winner.observed_tip, winningPath));
      if (settledPath) {
        const winningRow = await readClusterRow(winner.observed_tip, winningPath);
        const finalRow = await readClusterRow(retried.observed_tip, settledPath);
        const sharedCluster = (row: typeof winningRow) => row.active.clusters.find(cluster =>
          cluster.keys.some(key => key.canonical_key === shared.url_key));
        const winnerId = sharedCluster(winningRow)?.cluster_id;
        if (!winnerId) throw new Error("Winner did not record the shared story's UUID");
        expect(finalRow.observation_revision).toBe(winningRow.observation_revision + 1);
        expect(sharedCluster(finalRow)?.cluster_id).toBe(winnerId);
      }
    }
    for (const draft of clusterRowPaths(firstReceipt)) {
      if (draft === settledPath) {
        expect(finalReceipt.writes.find(write => write.path === draft)?.sha256)
          .not.toBe(firstReceipt.writes.find(write => write.path === draft)?.sha256);
      } else {
        expect(git(root, "ls-tree", retried.observed_tip, "--", draft)).toBe("");
      }
    }
    const finalIds: string[] = finalDay.items.map((item: { item_id: string }) => item.item_id);
    for (const id of [shared.item_id, fresh.item_id]) {
      expect(finalIds.filter(value => value === id)).toHaveLength(1);
    }
    const replay = await prepare(String(run + 2), [shared]);
    const duplicate = await executeAdmittedPublisher(replay);
    expect(duplicate).toMatchObject({
      status: "no-changes", observed_tip: retried.observed_tip, items_planned: 1, items_published: 0, items_failed: 0,
    });
    expect(git(root, "ls-remote", "origin", "refs/heads/main").split(/\s+/)[0]).toBe(retried.observed_tip);
  } finally {
    try { await writeFile(release, ""); }
    catch { console.error("Could not release the local Git push barrier"); }
    controller.abort();
    if (loser !== undefined) {
      try { await loser; }
      catch { console.error("The local losing candidate did not complete"); }
    }
    if (oldConfig === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = oldConfig;
    if (oldNoSystem === undefined) delete process.env.GIT_CONFIG_NOSYSTEM;
    else process.env.GIT_CONFIG_NOSYSTEM = oldNoSystem;
    await rm(scratch, { recursive: true, force: true });
  }
}

test("retries a losing candidate without losing winner evidence", () => exercisePublisher("race"), 1_800_000);
test("checks nonempty retained work without publishing", () => exercisePublisher("retained"), 1_800_000);
