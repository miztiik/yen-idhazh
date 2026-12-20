/** Do retry and retained recovery preserve the verified publication base? */
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { chmod, lstat, mkdir, mkdtemp, readFile, realpath, rm, stat, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { expect, test } from "bun:test";
import {
  COMPACT_INDEX_VERSION, CompactIndexSchema, createRootContext, readDigestSelection, StoryClustersRowContract,
} from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "../../../packages/common-contracts/src/ledger-catalog";
import {
  PublicationInventoryDefaults, PublicationInventorySchema,
} from "@idhazh/common-contracts/schemas/publication-inventory";
import { RunManifestSchema } from "@idhazh/common-contracts/schemas/run-manifest";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { RecordTaskPerformanceResponseSchema } from "@idhazh/task-performance/api";
import { CORPUS_SETTINGS_PATH, loadCorpusSettings } from "@idhazh/harvest-corpus/config";
import { CORPUS_VERSION, CorpusSnapshotSchema } from "@idhazh/harvest-corpus/contracts";
import { CORPUS_MANIFEST_NAME, corpusPartPath, hashBytes } from "@idhazh/harvest-corpus/snapshot";
import { ZipFile } from "yazl";
import { persistLedger } from "../../../packages/ledger-file-writer/src/index";
import { readLedgerFile } from "../../../packages/ledger-file-writer/src/read-ledger-file";
import { plannerRecordings } from "../../../packages/ledger-file-writer/test/planner-recordings";
import { admitDigestInput } from "../../../backend/digest-publication/src/admit-digest-input";
import { materializePublishedInputs } from "../../../backend/digest-publication/src/materialize-published-inputs";
import {
  AT, DATE, pipelineInputs, selectedArticle, selection, shard, workerPayloads,
} from "../../../backend/digest-publication/test/read-worker-fixtures";
import { collectPublisherPerformance } from "../src/collect-publisher-performance";
import { readDigestCorpusArticles } from "../src/acquire-digest-corpus-articles";
import { selectCurrentWorkerArchives } from "../src/download-current-worker-archives";
import { PublishDigestReceiptSchema } from "../src/declare-publisher-contracts";
import { executeAdmittedPublisher } from "../src/execute-publisher-command";
import { preparePublisherStartup } from "../src/prepare-publisher-startup";
import { loadDigestPublisherSettings } from "../src/read-digest-publisher-settings";
import { admitRestoredDigestInputs, admitRetainedInventory, restoreDigestInputs } from "../src/restore-digest-inputs";
import { prepareCorpusFromArticles } from "../src/prepare-publisher-corpus";
import { prepareOptionalDigestCorpus } from "../src/prepare-optional-digest-corpus";
import { CORPUS_HANDOFF_PATH } from "../src/read-digest-corpus-handoff";
import { readDigestIntakeSettings } from "../src/read-digest-intake-settings";
import { resolvePublishedSiteStateInputs } from "../src/resolve-published-site-state-inputs";
import { supervisePublisherTask } from "../src/supervise-publisher-task";
import { CORPUS_LEDGER, corpusReceiptContract } from "../src/digest-corpus-receipt-row";

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, env: { ...process.env }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function blob(cwd: string, revision: string, path: string): Buffer {
  return execFileSync("git", ["show", `${revision}:${path}`], {
    cwd, maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"],
  });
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

async function exercisePublisher(mode: "race" | "retained" | "operations") {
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
  let restoredOrigin: string | undefined;
  let removeHandoff = false;
  let fingerprintConfig: Buffer | undefined;
  let imported: Awaited<ReturnType<typeof materializePublishedInputs>> | undefined;
  const fingerprintPath = join(root, "config", "host-fingerprints.json");
  const importedRef = "refs/worktree/publication-input-state";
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
    const catalog = parseLedgerCatalog(await Bun.file(join(root, "config", "ledgers.json")).json());
    const indexed = mode === "operations"
      ? catalog.entries.filter(ledger => ledger.grain === "raw-and-compact"
        && (ledger.name === fixture.name || ledger.publish_to_data_explorer))
      : [catalog.require(fixture.name)];
    for (const ledger of indexed) {
      for (const period of ["daily", "monthly", "yearly"] as const) {
        const path = `compact/${ledger.prefix}/index/${period}.json`;
        const target = join(state, ...path.split("/"));
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, JSON.stringify(CompactIndexSchema.parse({
          version: COMPACT_INDEX_VERSION, ledger: ledger.name, period,
          entries: period === "daily" && ledger.name === fixture.name ? entries : [], coverage: [],
        })));
        statePaths.push(path);
      }
    }
    seedGit("read-tree", "--empty");
    seedGit("read-tree", "--prefix=config/", `${revision}:config`);
    seedGit("update-index", "--add", "--cacheinfo", `100644,${inventoryBlob},frontend/public/publication.json`);
    const corpusSettings = await loadCorpusSettings(join(root, CORPUS_SETTINGS_PATH));
    const corpusManifest = `${corpusSettings.dataset_root}/${CORPUS_MANIFEST_NAME}`;
    if (mode === "operations") {
      expect(await Bun.file(join(root, CORPUS_HANDOFF_PATH)).exists()).toBe(false);
      expect(git(root, "for-each-ref", "--count=1", "--format=%(objectname)", importedRef)).toBe("");
      const named = join(scratch, CORPUS_MANIFEST_NAME);
      await writeFile(named, JSON.stringify(CorpusSnapshotSchema.parse({
        version: CORPUS_VERSION, rows: 0, parts: [], rotation_month: null,
        month_capacity_rows: null, month_refresh_percent: null, opening_rows_remaining: 0, evicted_keys_this_month: [],
      })));
      seedGit("update-index", "--add", "--cacheinfo", `100644,${seedGit("hash-object", "-w", named)},${corpusManifest}`);
    }
    for (const path of statePaths) {
      const blob = seedGit("hash-object", "-w", join(state, ...path.split("/")));
      seedGit("update-index", "--add", "--cacheinfo", `100644,${blob},state/${path}`);
    }
    const seedTree = seedGit("write-tree");
    const seed = seedGit("commit-tree", seedTree, "-p", revision, "-m", "Seed publisher race");
    expect(seedGit("rev-parse", `${seed}:config`)).toBe(seedGit("rev-parse", `${revision}:config`));
    expect(seedGit("ls-tree", "--name-only", seed)).toBe(mode === "operations" ? "config\ncorpus\nfrontend\nstate" : "config\nfrontend\nstate");
    expect(seedGit("ls-tree", "--name-only", `${seed}:frontend`)).toBe("public");
    expect(seedGit("ls-tree", "--name-only", `${seed}:frontend/public`)).toBe("publication.json");
    expect(seedGit("ls-tree", "-r", "--name-only", `${seed}:state`)).toBe([...statePaths].sort().join("\n"));
    expect(JSON.parse(seedGit("show", `${seed}:frontend/public/publication.json`))).toEqual(inventory);
    expect(seedGit("ls-tree", seed, "--", dayPath)).toBe("");
    seedGit("update-ref", "refs/heads/main", seed);
    const config = join(scratch, "gitconfig");
    const switchOrigin = async (target: string) => {
      if (mode === "operations") {
        // Owned children must inherit the isolated origin even without this process's environment.
        restoredOrigin ??= git(root, "config", "--local", "--get", "remote.origin.url");
        git(root, "remote", "set-url", "origin", pathToFileURL(target).href);
      }
      await writeFile(config, "");
      git(root, "config", "--file", config, `url.${pathToFileURL(target).href}.insteadOf`, initialOrigin);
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
    const settings = await loadDigestPublisherSettings({ repository: root, revision, control: startupControl, listener: true });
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
        relativeWorkspace, currentSelection, members,
      };
    };
    if (mode === "operations") {
      const catalog = await Bun.file(join(root, "config", "sources.json")).json();
      const feed = catalog.feeds.find((row: { publisher_id?: string }) => row.publisher_id);
      if (feed === undefined) throw new Error("Named fixture needs a registered corpus publisher");
      const id = String(run);
      const chosen = { ...shared, feed_id: feed.id };
      const staged = await prepare(id, [chosen]);
      const { prepared, members, relativeWorkspace, source: { writer } } = staged;
      const opts = prepared.startup;
      const selectionDir = join(prepared.workspace, "selection");
      const workerDir = join(prepared.workspace, "worker-artifacts", "items-0");
      await mkdir(selectionDir);
      await mkdir(workerDir, { recursive: true });
      await writeFile(join(selectionDir, "selected-articles.json"), JSON.stringify(staged.currentSelection));
      for (const { name, bytes } of members) await writeFile(join(workerDir, name), bytes);
      const archive = await zipMembers(members);
      const metadata = { id: 1, name: "items-0", digest: `sha256:${hashBytes(archive)}`,
        created_at: when, expired: false, workflow_run: { id: run, head_sha: revision } };
      const jobs = { total_count: 1, entries: [{ name: "work (0)", status: "completed", started_at: when, completed_at: when }] };
      const intake = await readDigestIntakeSettings({ repository: root, revision, control: staged.control, limits: settings.limits });
      const provenance = { runId: id, attempt: 1, revision, dispatchCount: 1 };
      const savedWork = {
        source: provenance, jobs, selection: readDigestSelection(staged.currentSelection, 1),
        limits: intake.work, maxInputBytes: corpusSettings.max_input_bytes, signal,
        readZip: async ({ id: archiveId }: { id: number }) => {
          if (archiveId !== metadata.id) throw new Error("Unexpected saved worker archive");
          return archive;
        },
      };
      const previous = { total_count: 1, entries: [{ ...metadata,
        created_at: new Date(Date.parse(when) - 1000).toISOString().replace(".000Z", "Z") }] };
      expect(selectCurrentWorkerArchives({ ...provenance, inventory: previous }).size).toBe(1);
      await expect(readDigestCorpusArticles({ ...savedWork, artifacts: previous })).rejects.toThrow("current Work attempt");
      const articles = await readDigestCorpusArticles({ ...savedWork, artifacts: { total_count: 1, entries: [metadata] } });
      expect([...articles.keys()]).toEqual([`${chosen.item_id}.article.json`]);
      const append = await prepareOptionalDigestCorpus({ root, directory: relativeWorkspace, revision,
        run: opts.run, signal, allowWrites: true }, operation => prepareCorpusFromArticles({
        ...operation, root, date: day, trigger: "scheduled", run: opts.run, limits: settings.limits,
        writer, articles, settings: corpusSettings, control: staged.control, signal,
      }));
      removeHandoff = await Bun.file(join(root, CORPUS_HANDOFF_PATH)).exists();
      expect(removeHandoff).toBe(true);
      const corpusPerformance = RecordTaskPerformanceResponseSchema.parse(
        await Bun.file(join(prepared.directory, "corpus-task", "task-performance", "prepare-digest-corpus.json")).json());
      expect(corpusPerformance).toMatchObject({ status: "written", row: { outcome: "success", task_name: "prepare-digest-corpus" } });
      // The local oracle keeps the real recorder but does not query host placement.
      fingerprintConfig = await readFile(fingerprintPath);
      await writeFile(fingerprintPath, JSON.stringify({ ...JSON.parse(fingerprintConfig.toString("utf8")), metadata_url: null }));
      const result = await supervisePublisherTask({
        root, settings, request: { source: "current", mode: "publish" }, signal,
        startup: { ...opts, current: { selectionPath: `${relativeWorkspace}/selection/selected-articles.json`,
          artifactRoot: `${relativeWorkspace}/worker-artifacts`, dispatchCount: 1 } },
      });
      if (result.status === "refused" || result.observed_tip === null) throw new Error(`Scheduled command did not land: ${JSON.stringify(result)}`);
      await append();
      const delivered = result.observed_tip;
      const tree = CorpusSnapshotSchema.parse(JSON.parse(blob(root, delivered, corpusManifest).toString("utf8")));
      expect(tree.rows).toBe(1);
      const newPartPath = `${corpusSettings.dataset_root}/${corpusPartPath(tree.parts[0]!.sha256)}`;
      expect(hashBytes(blob(root, delivered, newPartPath))).toBe(tree.parts[0]!.sha256);
      const receipt = PublishDigestReceiptSchema.parse(await Bun.file(join(prepared.directory, "publisher-receipt.json")).json());
      expect(receipt.writes.find(row => row.path === newPartPath)?.kind).toBe("add");
      expect(receipt.writes.find(row => row.path === corpusManifest)?.kind).toBe("replace");
      const corpusRaw = receipt.writes.find(row => row.path.startsWith(`state/raw/${CORPUS_LEDGER}/`));
      if (!corpusRaw) throw new Error("Corpus part landed without its task receipt");
      const namedReceipt = join(scratch, basename(corpusRaw.path));
      await writeFile(namedReceipt, blob(root, delivered, corpusRaw.path));
      const held = await readLedgerFile(namedReceipt, CORPUS_LEDGER, corpusReceiptContract);
      expect(held.rows.map(row => row.row.status)).toEqual(["applied"]);
      const inputs = await resolvePublishedSiteStateInputs({
        repository: root, observedTip: delivered, scratchParent: prepared.directory, limits: settings.limits, control: staged.control,
      });
      imported = await materializePublishedInputs({ repositoryRoot: root, observedTip: delivered, stateInputs: inputs });
      const before = Buffer.from(blob(root, delivered, dayPath));
      expect(await readFile(join(root, dayPath))).toEqual(before);
      const npm = process.platform === "win32" ? [process.env.ComSpec ?? "cmd.exe", "/d", "/s", "/c", "npm"]
        : ["npm"];
      for (const command of ["build", "bundle-gate"]) {
        const site = Bun.spawn([...npm, "run", command], { cwd: join(root, "frontend"), stdin: "ignore",
          stdout: "ignore", stderr: "inherit", env: process.env });
        expect(await site.exited).toBe(0);
      }
      await writeFile(join(workerDir, `${chosen.item_id}.visual.json`), "{");
      const review = Bun.spawn([process.execPath, "services/digest-publisher/src/run-digest-review.ts",
        "--date", day, "--workspace", relativeWorkspace, "--dispatch-count", "1"], {
        cwd: root, stdin: "ignore", stdout: "ignore", stderr: "inherit",
        env: { ...process.env, GITHUB_JOB: "assemble", GITHUB_SHA: revision, GITHUB_RUN_ID: id, GITHUB_RUN_ATTEMPT: "1" },
      });
      expect(await review.exited).toBe(2);
      const reviewRow = RecordTaskPerformanceResponseSchema.parse(await Bun.file(join(prepared.directory,
        "review-task", "task-performance", "review-digest-day.json")).json());
      expect(reviewRow).toMatchObject({ status: "written", row: { outcome: "error", task_name: "review-digest-day" } });
      const tip = git(root, "--git-dir", bare, "rev-parse", "main");
      for (const performance of [corpusPerformance, reviewRow]) {
        if (performance.status !== "written") throw new Error("Optional task did not file a verified receipt");
        const path = performance.files[0].path;
        expect(blob(root, tip, `state/${path}`).byteLength).toBeGreaterThan(0);
      }
      expect(blob(root, tip, dayPath)).toEqual(before);
      expect(await readFile(join(root, dayPath))).toEqual(before);
      return;
    }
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
        expect(winningRow).toMatchObject({
          merges_verified_same_event: 0,
          merges_rejected_different_event: 0,
          merges_deferred_stage2: 0,
          verify_elapsed_ms: 0,
        });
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
    if (restoredOrigin !== undefined) git(root, "remote", "set-url", "origin", restoredOrigin);
    if (removeHandoff) await unlink(join(root, CORPUS_HANDOFF_PATH));
    if (fingerprintConfig !== undefined) await writeFile(fingerprintPath, fingerprintConfig);
    if (imported !== undefined) {
      const tracked: string[] = [];
      for (const path of new Set([...imported.materialized, ...imported.removedStateInputs])) {
        const target = join(root, ...path.split("/"));
        if (git(root, "ls-tree", revision, "--", path) !== "") tracked.push(path);
        else if (await Bun.file(target).exists()) await unlink(target);
      }
      if (tracked.length) git(root, "restore", "--source", revision, "--worktree", "--", ...tracked);
      git(root, "update-ref", "-d", importedRef, imported.observedTip);
    }
    await rm(scratch, { recursive: true, force: true });
  }
}

test("retries a losing candidate without losing winner evidence", () => exercisePublisher("race"), 1_800_000);
test("checks nonempty retained work without publishing", () => exercisePublisher("retained"), 1_800_000);
test("runs the scheduled native operation chain and isolates a failed review", () => exercisePublisher("operations"), 1_800_000);
