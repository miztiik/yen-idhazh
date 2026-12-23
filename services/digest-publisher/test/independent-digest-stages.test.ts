/** Does only the exact sealed Plan authorize one independent Work attempt? */
import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { COMPACT_INDEX_VERSION, CompactIndexSchema, createRootContext, readDigestSelection } from "@idhazh/common-contracts";
import {
  DIGEST_SELECTION_FILE, DIGEST_STAGE_EVIDENCE_VERSION, SELECTION_EVIDENCE_FILE, WORK_EVIDENCE_FILE,
  DigestWorkEvidenceSchema, type DigestArtifactReference,
} from "@idhazh/common-contracts/schemas/digest-stage-evidence";
import { ITEM_HEALTH_ROW_VERSION, ItemHealthRowSchema } from "@idhazh/common-contracts/schemas/item-health-row";
import {
  LLAMA_SERVING_CONTRACT_VERSION, type ModelObservation,
} from "@idhazh/common-contracts/schemas/llama-serving";
import { PublicationInventoryDefaults } from "@idhazh/common-contracts/schemas/publication-inventory";
import { RunManifestSchema } from "@idhazh/common-contracts/schemas/run-manifest";
import { persistLedger } from "@idhazh/ledger-file-writer";
import { apiOrigin } from "@idhazh/serve-pipeline-apis/settings";
import { ZipFile } from "yazl";
import {
  AT, DATE, pipelineInputs, selectedArticle, selection, workerPayloads,
} from "../../../backend/digest-publication/test/read-worker-fixtures";
import { plannerRecordings } from "../../../packages/ledger-file-writer/test/planner-recordings";
import { readLedgerFile } from "../../../packages/ledger-file-writer/src/read-ledger-file";
import { sealDigestPlan } from "../../feed-ingest-plan/scripts/seal-digest-plan";
import { buildDigestSelectedArtifact } from "../../feed-ingest-plan/src/build-digest-selected-artifact";
import { writeDigestWorkIndex } from "../../digest-worker/src/write-digest-work-index";
import { admitDigestServing, requireObservedDigestPlan } from "../../digest-worker/src/admit-digest-serving";
import { recordedDigestRelease, recordedDigestServing } from "../../digest-worker/test/recorded-digest-serving";
import { createPublisherApp } from "../src/create-publisher-app";
import {
  DIGEST_PUBLISH_PATH, PUBLISHER_LEASE_HEADER, PublishDigestReceiptSchema, PublishDigestReplySchema,
} from "../src/declare-publisher-contracts";
import { preparePublisherStartup } from "../src/prepare-publisher-startup";
import {
  digestReceiptsArtifactName, digestShardArtifactName, digestStageArtifactName, type DigestHandoffActions,
} from "../src/read-digest-handoff-actions";
import { loadDigestPublisherSettings } from "../src/read-digest-publisher-settings";
import { createDigestHandoffReader, DigestPlanMismatch } from "../src/resolve-digest-artifact-inputs";
import { sealedMembers } from "./sealed-work-receipts";

const ROOT = resolve(import.meta.dir, "../../..");
const repository = "test/digest";
const defaultBranch = "main";
const dispatchCount = 3;
const repositoryId = 6;
const work = { run_id: "29", attempt: 2 };
const limits = { maxResponseBytes: 1_000_000, maxArchiveBytes: 20_000_000, maxTotalArchiveBytes: 20_000_000,
  maxInventoryEntries: 30, maxExpandedBytes: 20_000_000, maxFileBytes: 10_000_000, maxMembers: 50 };
const bytes = (value: unknown) => Buffer.from(JSON.stringify(value));
const sha = (value: Uint8Array) => createHash("sha256").update(value).digest("hex");

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

async function zip(files: readonly { name: string; bytes: Uint8Array }[]) {
  const archive = new ZipFile();
  const chunks: Buffer[] = [];
  archive.outputStream.on("data", chunk => chunks.push(Buffer.from(chunk)));
  const completed = new Promise<Buffer>((finish, reject) => {
    archive.outputStream.once("end", () => finish(Buffer.concat(chunks)));
    archive.outputStream.once("error", reject);
  });
  for (const file of files) archive.addBuffer(Buffer.from(file.bytes), file.name);
  archive.end();
  return completed;
}

/** Replay serialized Actions responses from a separate artifact directory. */
function artifactStore(root: string, revision: string) {
  const metadata = new Map<string, string>();
  const inventory = new Map<string, unknown[]>();
  let nextId = 70;
  const zipReads = new Set<string>();
  const actions: DigestHandoffActions = {
    async json(endpoint) {
      const path = metadata.get(endpoint);
      if (path === undefined) throw new Error(`Unexpected artifact endpoint: ${endpoint}`);
      return JSON.parse(await readFile(path, "utf8"));
    },
    async list(endpoint, key) {
      const value = await actions.json(endpoint) as { total_count: number; [key: string]: unknown };
      return { total_count: value.total_count, entries: value[key] as unknown[] };
    },
    async readZip(artifact) {
      zipReads.add(String(artifact.id));
      return readFile(join(root, `${artifact.id}.zip`));
    },
  };
  async function record(endpoint: string, value: unknown) {
    const path = join(root, `${endpoint.replaceAll("/", "-")}.json`);
    await writeFile(path, bytes(value));
    metadata.set(endpoint, path);
  }
  function job(owner: typeof work, name: string, conclusion: string | null) {
    return { id: nextId++, run_id: Number(owner.run_id), run_attempt: owner.attempt, head_sha: revision,
      name, conclusion, status: conclusion === null ? "in_progress" : "completed",
      started_at: AT, completed_at: conclusion === null ? null : AT };
  }
  async function attempt(owner: typeof work, stage: "plan" | "work", status: string, conclusion: string | null, jobs: unknown[]) {
    const endpoint = `actions/runs/${owner.run_id}/attempts/${owner.attempt}`;
    const repo = { id: repositoryId, full_name: repository };
    await record(endpoint, { id: Number(owner.run_id), run_attempt: owner.attempt, head_sha: revision,
      head_branch: defaultBranch, path: `.github/workflows/digest-${stage}.yml`, event: "workflow_dispatch",
      repository: repo, head_repository: repo, run_started_at: AT, status, conclusion });
    await record(`${endpoint}/jobs`, { total_count: jobs.length, jobs });
  }
  async function upload(owner: typeof work, name: string, files: Parameters<typeof zip>[0]) {
    const archive = await zip(files);
    const id = nextId++;
    const archive_sha256 = sha(archive);
    const artifact = { id, name, digest: `sha256:${archive_sha256}`, created_at: AT, expired: false,
      workflow_run: { id: Number(owner.run_id), repository_id: repositoryId,
        head_repository_id: repositoryId, head_branch: defaultBranch, head_sha: revision } };
    const artifacts = inventory.get(owner.run_id) ?? [];
    await writeFile(join(root, `${id}.zip`), archive);
    await record(`actions/artifacts/${id}`, artifact);
    inventory.set(owner.run_id, [...artifacts, artifact]);
    await record(`actions/runs/${owner.run_id}/artifacts`, { total_count: artifacts.length + 1, artifacts: [...artifacts, artifact] });
    return { ...owner, artifact_id: String(id), archive_sha256 };
  }
  return { actions, repository, defaultBranch, upload, attempt, job, zipReads };
}

async function independentInputs(root: string, directory: string, revision: string) {
  const archiveDirectory = join(directory, "artifact-store");
  await mkdir(archiveDirectory);
  const store = artifactStore(archiveDirectory, revision);
  const selected = readDigestSelection(selection([
    selectedArticle(1), selectedArticle(2, { worker: 1 }), selectedArticle(3, { worker: 1 }),
  ]), dispatchCount).articles;
  const config = await Bun.file(join(root, "config", "idhazh.json")).json();
  const { binding } = await recordedDigestServing(root);
  const controls = { shard_timeout_minutes: config.run.shard_timeout_minutes, faithfulness: false,
    llama_cpp_release: recordedDigestRelease, model_observation: binding.model_observation };
  async function plan(runId: string, substitute = false, legacy = false) {
    const owner = { run_id: runId, attempt: 1 };
    const capture = buildDigestSelectedArtifact({
      header: { date: DATE, run_id: `${DATE}-${runId}`, attempt: owner.attempt, evaluated_at: AT },
      content: selected.map(article => ({ ...article,
        article_text: `${substitute ? "Different captured" : "Original captured"} ${article.article_text}`,
      })),
      extractions: new Map(selected.map(article => [article.url_key, article])),
      tiers: new Map(selected.map(article => [article.feed_id, article.tier])),
      configSha256: "a".repeat(64), producerSha: revision, rankOffset: 0,
    });
    const raw = bytes(capture);
    const observed = sealDigestPlan({
      date: DATE, dispatch_count: dispatchCount, controls, trace: createRootContext(), bytes: raw,
      writer: { run_id: capture.run_id, attempt: owner.attempt, git_sha: revision,
        pipeline_name: "digest", job: "plan-feed-ingestion", task_name: "plan-feed-ingestion",
        shard: 0, producer: "feed-ingest-plan.runner" },
    });
    const { model_observation, ...legacyControls } = observed.controls;
    const seal = legacy ? { ...observed, version: DIGEST_STAGE_EVIDENCE_VERSION, controls: legacyControls } : observed;
    await store.attempt(owner, "plan", "completed", "success", [store.job(owner, "plan-feed-ingestion", "success")]);
    return store.upload(owner,     digestStageArtifactName("plan", owner), [
      { name: DIGEST_SELECTION_FILE, bytes: raw }, { name: SELECTION_EVIDENCE_FILE, bytes: bytes(seal) },
    ]);
  }
  const planRef = await plan("17");
  const replacement = await plan("18", true);
  const historical = await plan("19", false, true);
  const reader = () => createDigestHandoffReader({ ...store, limits, signal: new AbortController().signal });
  const original = await reader().readPlan(planRef);
  const servingEnv = {
    LLAMA_CPP_RELEASE: JSON.stringify(controls.llama_cpp_release),
    LLAMA_MODEL_OBSERVATION: JSON.stringify(controls.model_observation),
  };
  expect(admitDigestServing(servingEnv, original.seal)).toMatchObject({ observation: controls.model_observation });
  expect(() => admitDigestServing({
    ...servingEnv,
    LLAMA_MODEL_OBSERVATION: JSON.stringify({ ...controls.model_observation, preset_sha256: "f".repeat(64) }),
  }, original.seal)).toThrow("differs from the exact observed Plan");
  const legacy = await reader().readPlan(historical);
  expect(legacy.seal.version).toBe(DIGEST_STAGE_EVIDENCE_VERSION);
  expect(() => requireObservedDigestPlan(legacy.seal)).toThrow("Run Digest Plan again");
  const substitute = await reader().readPlan(replacement);
  expect(substitute.selection.articles.map(({ item_id, worker_assignment }) => [item_id, worker_assignment]))
    .toEqual(original.selection.articles.map(({ item_id, worker_assignment }) => [item_id, worker_assignment]));
  expect(substitute.seal.selection_sha256).not.toBe(original.seal.selection_sha256);

  const workDirectory = join(directory, "work-execution");
  await mkdir(workDirectory);
  const selectedArticlesPath = join(workDirectory, DIGEST_SELECTION_FILE);
  await writeFile(selectedArticlesPath, original.bytes);
  const workRunId = `${DATE}-${work.run_id}`;
  const shardJobs = [];
  for (const shard of [0, 1]) {
    const itemsDirectory = join(workDirectory, `items-${shard}`);
    const writer = { run_id: workRunId, attempt: work.attempt, git_sha: revision, shard,
      pipeline_name: "digest", job: "work", task_name: "work", producer: "services.digest_worker" };
    const launch = {
      selectedArticlesPath, itemsDirectory, dispatchCount, writer, shard, plan: original.seal,
    };
    const launchPath = join(workDirectory, `launch-${shard}.json`);
    const performanceDirectory = join(workDirectory, `performance-${shard}`);
    await writeFile(launchPath, bytes({
      work: { ...launch, root, performanceDirectory, faithfulness: controls.faithfulness },
      record: { ...launch, stateRoot: join(workDirectory, `record-${shard}`), configDirectory: join(root, "config") },
      ...(shard === 1 ? { interruptOn: "work item 3" } : {}),
    }));
    const child = Bun.spawn([process.execPath, join(ROOT, "services", "digest-worker", "test", "produce-independent-work.ts"), launchPath],
      { cwd: workDirectory, stdout: "ignore", stderr: "pipe" });
    const [exit, diagnostics] = await Promise.all([child.exited, new Response(child.stderr).text()]);
    expect(exit, diagnostics).toBe(0);
    const outcome = shard === 0 ? "success" : "failure";
    expect(await Bun.file(join(performanceDirectory, "oracle-outcome.json")).json()).toEqual({ outcome, items_recorded: 1 });
    const completed = selected[shard]!.item_id;
    const named = ["inputs.json", ...["article", "summary", "health", "visual"].map(kind => `${completed}.${kind}.json`)];
    if (shard === 1) named.push(`${selected[2]!.item_id}.article.json`);
    await store.upload(work, digestShardArtifactName(work, shard), await Promise.all(named.map(async name => ({
      name, bytes: await readFile(join(itemsDirectory, name)),
    }))));
    await store.upload(work, digestReceiptsArtifactName(work, shard), sealedMembers({
      shard, revision, run: { runId: workRunId, attempt: work.attempt }, date: DATE,
    }));
    shardJobs.push(store.job(work, `work (${shard})`, outcome));
  }
  shardJobs.push(store.job(work, "work (2)", "success"));
  await store.attempt(work, "work", "in_progress", null, [...shardJobs, store.job(work, "seal-work", null)]);
  const planForWork = { ...original, assignedShards: new Set(original.selection.articles.map(article => article.worker_assignment)) };
  const makeIndex = (planInput = planForWork) => writeDigestWorkIndex({ ...store, work: { ...work, revision }, plan: planInput });
  await expect(makeIndex({ ...planForWork, assignedShards: new Set([0, 1, 2]) }))
    .rejects.toThrow("Missing assigned successful worker archive");
  const index = await makeIndex();
  expect(index.trace.links).toEqual([{ traceId: original.seal.trace.traceId, spanId: original.seal.trace.spanId }]);
  const workRef = await store.upload(work, digestStageArtifactName("work", work), [{ name: WORK_EVIDENCE_FILE, bytes: bytes(index) }]);
  await store.attempt(work, "work", "completed", "failure", [...shardJobs, store.job(work, "seal-work", "success")]);
  const matched = await reader().readHandoff({ plan: planRef, work: workRef });
  expect(matched.admission.workers).toMatchObject({ runId: workRunId, dispatchCount,
    failedItemIds: [selected[2]!.item_id], inputs: { model_observation: controls.model_observation } });
  expect(matched.admission.workers.items.map(item => item.health?.run_id ?? null)).toEqual([workRunId, workRunId, null]);
  expect(matched.links).toEqual([...index.trace.links, { traceId: index.trace.traceId, spanId: index.trace.spanId }]);
  expect(index.shards.map(shard => shard.receipts !== null)).toEqual([true, true, false]);
  expect(matched.workEvidence).toMatchObject({
    run: { runId: workRunId, attempt: work.attempt, date: DATE }, revision,
    receipts: { unavailable: false },
  });
  expect([...matched.workEvidence.receipts.archives.keys()]).toEqual([0, 1]);
  const receiptsFile = join(archiveDirectory, `${index.shards[1]!.receipts!.artifact_id}.zip`);
  const sealedReceipts = await readFile(receiptsFile);
  await writeFile(receiptsFile, Buffer.from("not the sealed archive"));
  const degraded = await reader().readHandoff({ plan: planRef, work: workRef });
  expect([...degraded.workEvidence.receipts.archives.keys()]).toEqual([0]);
  expect(degraded.workEvidence.receipts.unavailable).toBe(true);
  expect(degraded.admission.workers.failedItemIds).toEqual(matched.admission.workers.failedItemIds);
  await writeFile(receiptsFile, sealedReceipts);
  store.zipReads.clear();
  await expect(reader().readHandoff({ plan: replacement, work: workRef })).rejects.toBeInstanceOf(DigestPlanMismatch);
  expect([...store.zipReads]).toEqual([replacement.artifact_id, workRef.artifact_id]);

  return { store, planRef, workRef, replacement, workRunId };
}

test("independent Digest artifacts bind the old dispatch, settled partials and original captured text", async () => {
  const scratch = join(process.cwd(), `independent-digest-artifacts-${randomUUID()}`);
  await mkdir(scratch);
  try { await independentInputs(ROOT, scratch, git(ROOT, "rev-parse", "HEAD")); }
  finally { await rm(scratch, { recursive: true, force: true }); }
}, 120_000);

test("independent publication accepts only companion evidence that matches its sealed Plan", async () => {
  const scratch = join(process.cwd(), `independent-model-evidence-${randomUUID()}`);
  await mkdir(scratch);
  try {
    const revision = "a".repeat(40);
    const store = artifactStore(scratch, revision);
    const plan = { run_id: "17", attempt: 1 };
    const selected = selectedArticle(1);
    const selectionBytes = bytes(selection([selected]));
    const inputs = pipelineInputs();
    const primary = {
      repo: "fixture/model", file: "model.gguf", revision, byte_count: 100,
      content_id: { kind: "sha256", digest: inputs.model_sha256 },
    } as const;
    const companion = {
      repo: primary.repo, file: "chat_template.jinja", revision, byte_count: 10,
      content_id: { kind: "git-blob", digest: "b".repeat(40) },
    } as const;
    const observation: ModelObservation = {
      version: LLAMA_SERVING_CONTRACT_VERSION, models_file: "models/example.json",
      model_id: "model", preset_sha256: "c".repeat(64), files: [primary, companion],
    };
    await store.attempt(plan, "plan", "completed", "success", [store.job(plan, "plan-feed-ingestion", "success")]);
    await store.attempt(work, "work", "completed", "failure", [
      store.job(work, "work (0)", "failure"), store.job(work, "seal-work", "success"),
    ]);
    async function read(planObservation: ModelObservation, workObservation?: ModelObservation) {
      const seal = sealDigestPlan({
        date: DATE, dispatch_count: 1, bytes: selectionBytes, trace: createRootContext(),
        controls: { shard_timeout_minutes: 1, faithfulness: false,
          llama_cpp_release: recordedDigestRelease, model_observation: planObservation },
        writer: { run_id: `${DATE}-${plan.run_id}`, attempt: plan.attempt, git_sha: revision,
          pipeline_name: "digest", job: "plan-feed-ingestion", task_name: "plan-feed-ingestion",
          shard: 0, producer: "feed-ingest-plan.runner" },
      });
      const planRef = await store.upload(plan, digestStageArtifactName("plan", plan), [
        { name: DIGEST_SELECTION_FILE, bytes: selectionBytes }, { name: SELECTION_EVIDENCE_FILE, bytes: bytes(seal) },
      ]);
      const artifact = await store.upload(work, digestShardArtifactName(work, 0), [
        workerPayloads(selected).find(member => member.name.endsWith(".article.json"))!,
        { name: "inputs.json", bytes: bytes({ ...inputs, model_observation: workObservation }) },
      ]);
      const index = DigestWorkEvidenceSchema.parse({
        version: DIGEST_STAGE_EVIDENCE_VERSION, date: DATE, trace: createRootContext(),
        plan: planRef, selection_sha256: seal.selection_sha256,
        writer: { run_id: `${DATE}-${work.run_id}`, attempt: work.attempt, git_sha: revision,
          pipeline_name: "digest", job: "seal-work", task_name: "seal-work", shard: 0, producer: "services.digest_worker" },
        shards: [{ shard: 0, outcome: "failure", artifact, receipts: null }],
      });
      const workRef = await store.upload(work, digestStageArtifactName("work", work), [
        { name: WORK_EVIDENCE_FILE, bytes: bytes(index) },
      ]);
      return createDigestHandoffReader({ ...store, limits, signal: new AbortController().signal })
        .readHandoff({ plan: planRef, work: workRef });
    }

    expect((await read(observation, observation)).admission.workers.inputs?.model_observation).toEqual(observation);
    expect((await read({ ...observation, files: [primary] })).admission.workers.inputs?.model_observation).toBeUndefined();
    await expect(read(observation)).rejects.toBeInstanceOf(DigestPlanMismatch);
    await expect(read(observation, { ...observation,
      files: [primary, { ...companion, content_id: { kind: "git-blob", digest: "e".repeat(40) } }],
    })).rejects.toBeInstanceOf(DigestPlanMismatch);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}, 60_000);

async function seedOrigin(root: string, scratch: string, revision: string) {
  const bare = join(scratch, "origin.git");
  git(scratch, "init", "--bare", "--initial-branch=main", bare);
  const objects = git(root, "rev-parse", "--path-format=absolute", "--git-path", "objects");
  await writeFile(join(bare, "objects", "info", "alternates"), `${objects.replaceAll("\\", "/")}\n`);
  const at = (path: string) => join(scratch, ...path.split("/"));
  const seed = (...args: string[]) => execFileSync("git", ["--git-dir", bare, "--work-tree", scratch, ...args], {
    cwd: scratch, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: {
      ...process.env, GIT_INDEX_FILE: at("seed.index"),
      GIT_AUTHOR_NAME: "Digest oracle", GIT_AUTHOR_EMAIL: "test@example.invalid",
      GIT_COMMITTER_NAME: "Digest oracle", GIT_COMMITTER_EMAIL: "test@example.invalid",
    },
  }).trim();
  seed("read-tree", "--empty");
  seed("read-tree", "--prefix=config/", `${revision}:config`);
  async function include(path: string, value?: unknown) {
    if (value !== undefined) {
      await mkdir(dirname(at(path)), { recursive: true });
      await writeFile(at(path), bytes(value));
    }
    seed("update-index", "--add", "--cacheinfo", `100644,${seed("hash-object", "-w", at(path))},${path}`);
  }
  await include("frontend/public/publication.json", PublicationInventoryDefaults);
  const fixture = plannerRecordings(DATE).find(recording => recording.name === "selected-articles")!;
  const registration = { name: fixture.name, family: "feed-ingest-plan", prefix: ["feed-ingest-plan", fixture.name],
    grain: "raw-and-compact" as const, lifecycle_status: "active" as const };
  const packed = await persistLedger({
    ledger: fixture.name, rowContract: fixture.contract, rows: [fixture.row], registryEntry: registration,
    outputRoot: at("state"), ledgerSettings: { format: "parquet", compression_raw: "snappy", compression_compact: "zstd" },
    period: { tier: "compact", period: "daily", covers: DATE, builtFrom: 1 }, updatedAt: AT,
  });
  const path = `state/${packed.files[0]!.path}`;
  await include(path);
  for (const period of ["daily", "monthly", "yearly"] as const) {
    await include(`state/compact/feed-ingest-plan/${fixture.name}/index/${period}.json`, CompactIndexSchema.parse({
      version: COMPACT_INDEX_VERSION, ledger: fixture.name, period, coverage: [],
      entries: period === "daily" ? [{ covers: DATE, rows: 1, bytes: Bun.file(at(path)).size }] : [],
    }));
  }
  const base = seed("commit-tree", seed("write-tree"), "-p", revision, "-m", "Seed independent Digest oracle");
  seed("update-ref", "refs/heads/main", base);
  return { bare, base };
}

const ownedRoot = process.env.INDEPENDENT_DIGEST_ORACLE_CHECKOUT;
test.skipIf(ownedRoot === undefined)("independent Digest check-only produces a candidate and never writes Git", async () => {
  const root = await realpath(ownedRoot!);
  if (root === await realpath(ROOT) || !(await lstat(join(root, ".git"))).isDirectory()
    || git(root, "status", "--porcelain", "--untracked-files=no") !== "") {
    throw new Error("The independent Digest oracle requires a clean disposable checkout");
  }
  const revision = git(root, "rev-parse", "HEAD");
  const privateRoot = join(root, "backend", "var");
  await mkdir(privateRoot, { recursive: true });
  const scratch = await mkdtemp(join(privateRoot, "independent-digest-"));
  const original = git(root, "config", "--local", "--get", "remote.origin.url");
  const fingerprintPath = join(root, "config", "host-fingerprints.json");
  const fingerprint = await readFile(fingerprintPath);
  try {
    const { bare, base } = await seedOrigin(root, scratch, revision);
    const target = pathToFileURL(bare).href;
    git(root, "remote", "set-url", "origin", target);
    expect(git(root, "remote", "get-url", "--all", "origin")).toBe(target);
    expect(git(root, "remote", "get-url", "--push", "--all", "origin")).toBe(target);
    // Keep real local task recording; the replay never queries hosted placement.
    await writeFile(fingerprintPath, bytes({ ...JSON.parse(fingerprint.toString("utf8")), metadata_url: null }));
    const { store, planRef, workRef, replacement, workRunId } = await independentInputs(root, scratch, revision);
    const signal = new AbortController().signal;
    const startupControl = () => ({ deadline: performance.now() + 180_000, signal });
    const settings = await loadDigestPublisherSettings({
      repository: root, revision, control: startupControl(), listener: true,
    });
    const server = settings.server!;
    async function command(runId: string, plan: DigestArtifactReference, mode: "check-only" | "publish") {
      const directory = join(scratch, `publisher-${runId}`);
      await mkdir(directory);
      const workspace = relative(root, directory).replaceAll("\\", "/");
      const own = await preparePublisherStartup({
        root, pid: process.pid, control: startupControl(), limits: settings.limits,
        startup: { group: "digest-publisher", revision, server, nonce: randomUUID(), workspace, directory: workspace,
          job: "assemble", runner: "test", writesAllowed: mode === "publish",
          run: { run_id: runId, attempt: 1, started_at: new Date().toISOString(), context: createRootContext() } },
      });
      const lease = randomBytes(32).toString("hex");
      const app = createPublisherApp({
        prepared: { ...own, openHandoffArtifacts: async () => store }, lease, settings: settings.http, signal,
      });
      const url = new URL(DIGEST_PUBLISH_PATH, apiOrigin(server));
      const response = await app.fetch(new Request(url, {
        method: "POST", headers: { Host: url.host, "Content-Type": "application/json", [PUBLISHER_LEASE_HEADER]: lease },
        body: JSON.stringify({ source: "handoff", plan, work: workRef, mode }),
      }));
      return { directory, status: response.status, reply: PublishDigestReplySchema.parse(await response.json()) };
    }
    const checked = await command("41", planRef, "check-only");
    expect(checked.status).toBe(200);
    expect(checked.reply).toMatchObject({
      status: "checked-only", source_run_id: work.run_id, source_attempt: work.attempt, source_revision: revision,
      items_planned: 3, items_published: 2, items_failed: 1, observed_tip: null,
    });
    const receipt = PublishDigestReceiptSchema.parse(await Bun.file(join(checked.directory, "publisher-receipt.json")).json());
    expect(receipt).toMatchObject({ base_commit: base, writer: { run_id: `${DATE}-41`, job: "assemble", git_sha: revision } });
    const checkedPath = (path: string) => join(checked.directory, "checked-candidate", ...path.split("/"));
    const manifest = RunManifestSchema.parse(await Bun.file(checkedPath(`frontend/public/digest/${DATE.replaceAll("-", "/")}/run.json`)).json());
    expect(manifest.runs).toMatchObject([{ run_id: workRunId, shards: dispatchCount, items_planned: 3, items_failed: 1 }]);
    const census = receipt.writes.find(file => file.path.startsWith("state/raw/item-health/"))!;
    const held = await readLedgerFile(checkedPath(census.path), "item-health",
      { schema: ItemHealthRowSchema, schemaVersion: ITEM_HEALTH_ROW_VERSION });
    expect(held.envelope.identity).toMatchObject(receipt.writer);
    expect(held.rows.map(row => row.row.run_id)).toEqual([workRunId, workRunId, workRunId]);
    expect(held.rows.filter(row => row.row.outcome === "failed")).toHaveLength(1);
    expect(git(root, "ls-remote", "origin", "refs/heads/main").split(/\s+/u)[0]).toBe(base);

    store.zipReads.clear();
    const refused = await command("42", replacement, "publish");
    expect(refused.status).toBe(422);
    expect(refused.reply).toMatchObject({ status: "refused", code: "PLAN_MISMATCH" });
    expect([...store.zipReads]).toEqual([replacement.artifact_id, workRef.artifact_id]);
    expect(await Bun.file(join(refused.directory, "publisher-receipt.json")).exists()).toBe(false);
    expect(await Bun.file(join(refused.directory, "task-performance", "assemble.json")).exists()).toBe(false);
    expect(git(root, "ls-remote", "origin", "refs/heads/main").split(/\s+/u)[0]).toBe(base);
  } finally {
    git(root, "remote", "set-url", "origin", original);
    await writeFile(fingerprintPath, fingerprint);
    await rm(scratch, { recursive: true, force: true });
  }
}, 600_000);
