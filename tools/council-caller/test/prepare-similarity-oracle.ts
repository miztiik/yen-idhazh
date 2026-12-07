/** Prepare operator-authored pairs with the existing Python draw and a file-only origin. */
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import { SIMILARITY_JUDGE_ID } from "@idhazh/content-similarity-judge/contracts";
import { readPairCsv, similaritySlots } from "@idhazh/content-similarity-judge/prepared";
import { collectorEventFile } from "../src/council-report-slots";
import { sealCouncilReport } from "../src/seal-council-report";
import { command, DAY, git, localCouncil, oracleArchive, pythonOutput, ROOT, RUN } from "./prepare-council-oracle";

const BASE = "backend/var/council";
const DAY_PATH = `frontend/public/digest/${DAY.replaceAll("-", "/")}/digest.json`;
const JUDGE = `config/judges/${SIMILARITY_JUDGE_ID}.json`;
const CANARIES = "config/judges/content-similarity-canaries.json";
const at = `${DAY}T06:00:00Z`;

function operatorDay() {
  const stories = [
    { title: "Ferry service resumes", summary: "The ferry between Alder and Bay Harbor resumed on Friday after the damaged berth reopened." },
    { title: "Harbor berth reopens", summary: "Passengers rode the Alder to Bay Harbor ferry on Friday for the first time since repairs closed the berth." },
    { title: "Village establishes night market", summary: "A market in Riverton began serving dinner under the clock tower on Friday. It will be open twice a week." },
  ];
  const items = stories.map((story, index) => ({
    ...story, item_id: `world-0${index + 1}`, vertical: "world", source_url: `https://wire${index + 1}.test/news`,
    source_id: `wire-${index + 1}`, source_name: `Paper ${index + 1}`, band: "high", rank_score: 1,
    introduced_by_run: 1,
  }));
  const vectors = Object.fromEntries(items.map(({ item_id }, index) => {
    const buffer = Buffer.alloc(384);
    const radians = [0, 15, 52][index]! * Math.PI / 180;
    buffer[0] = Math.round(127 * Math.cos(radians));
    buffer[1] = Math.round(127 * Math.sin(radians));
    return [item_id, buffer.toString("base64")];
  }));
  return {
    version: "2026-12-03", date: DAY, generated_at: at, partial: false,
    items_planned: items.length, items_failed: 0,
    runs: [{ n: 1, at, items_added: items.length }],
    verticals: [{ id: "world", display_name: "World", count: items.length }],
    items, embeddings: { model_id: "all-minilm-l6-v2-quantized", dimensions: 384, dtype: "int8", vectors },
  };
}

export async function prepareSimilarityOracle(input: {
  directory: Awaited<ReturnType<typeof oracleArchive>>; nativeOrigin: string; paused?: boolean; typescript?: boolean;
  configuredWidth?: boolean;
}) {
  const { directory, nativeOrigin, paused = false } = input;
  const root = await mkdtemp(join(directory.scratch, "sim-"));
  const origin = `${root}.git`;
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(?:GIT_|GITHUB_|GH_|COUNCIL_|IDHAZH_MACHINE_)/.test(key)) delete env[key];
  }
  command(root, env, ["tar", "-xf", directory.archive]);
  await symlink(join(ROOT, "services"), join(root, "services"), process.platform === "win32" ? "junction" : "dir");
  const configObject = z.record(z.string(), z.unknown());
  const edit = async (relative: string, update: (value: Record<string, unknown>) => object) => {
    const file = join(root, relative);
    await writeFile(file, JSON.stringify(update(configObject.parse(await Bun.file(file).json()))));
  };
  await edit("config/idhazh.json", value => ({
    ...value, model_server: { ...configObject.parse(value.model_server), base_url: nativeOrigin },
    assemble: { ...configObject.parse(value.assemble), same_story: {
      ...configObject.parse(configObject.parse(value.assemble).same_story), use_title_vectors: false,
    } },
    observability: { ...configObject.parse(value.observability),
      host_fingerprint_placement_enabled: false, host_fingerprint_bandwidth_jobs: [] },
  }));
  if (!input.configuredWidth) await edit("config/llm_council.json", value => ({ ...value, shards: 1 }));
  const { shards } = z.object({ shards: z.int().positive() }).parse(await Bun.file(join(root, "config", "llm_council.json")).json());
  await edit(JUDGE, value => ({
    ...value, lifecycle_status: paused ? "paused" : "active", draw: { ...configObject.parse(value.draw), pair_budget: 20 },
  }));
  await edit(CANARIES, value => ({
    ...value, pairs: z.array(z.looseObject({ kind: z.string() })).parse(value.pairs)
      .filter((pair, index, pairs) => pairs.findIndex(other => other.kind === pair.kind) === index),
  }));
  const selectedSettings = await Bun.file(join(ROOT, "config", "hono-server.json")).json();
  for (const group of ["similarity-judge", "machine"]) {
    const held = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
    selectedSettings.listeners[group].port = held.port;
    await held.stop(true);
  }
  await writeFile(join(root, "config", "hono-server.json"), JSON.stringify(selectedSettings));
  await cp(join(ROOT, "config", "council-worker-routing.json"), join(root, "config", "council-worker-routing.json"));
  await mkdir(dirname(join(root, DAY_PATH)), { recursive: true });
  await writeFile(join(root, DAY_PATH), JSON.stringify(operatorDay()));
  git(root, "init", "-q", "--initial-branch=main");
  git(root, "add", "--", DAY_PATH);
  git(root, "commit", "-qm", "Seed private similarity comparison");
  git(root, "init", "-q", "--bare", "--initial-branch=main", origin);
  git(root, "remote", "add", "origin", origin);
  git(root, "push", "-q", "origin", "main");

  const git_sha = git(root, "rev-parse", "HEAD");
  Object.assign(env, {
    PYTHONPATH: join(root, "backend"), GITHUB_RUN_ATTEMPT: "1", GITHUB_RUN_ID: "1000", GITHUB_SHA: git_sha,
    GITHUB_WORKSPACE: root, COUNCIL_COMMIT: git_sha, COUNCIL_RUN_ID: RUN,
    GIT_ALLOW_PROTOCOL: "file", GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
    GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "safe.bareRepository", GIT_CONFIG_VALUE_0: "explicit",
    GIT_AUTHOR_NAME: "Council fixture", GIT_AUTHOR_EMAIL: "fixture@example.test",
    GIT_COMMITTER_NAME: "Council fixture", GIT_COMMITTER_EMAIL: "fixture@example.test",
  });
  const output = (text: Buffer, key: string) => {
    const line = text.toString().split(/\r?\n/).find(row => row.startsWith(`${key}=`));
    if (line === undefined) throw new Error(`Missing ${key} from Council planning`);
    return line.slice(key.length + 1);
  };
  const plannerEvent = `${BASE}/outgoing/planner/events/planner.jsonl`;
  const run = (args: string[], extra: NodeJS.ProcessEnv = {}, expected = 0) =>
    command(root, { ...env, ...extra }, ["python", ...args], expected);
  const draft = run(["-m", "idhazh.council.night_plan", "--run-id", RUN, "--commit", git_sha, "--mode", "manual",
    "--dispatched", DAY, "--judges", JSON.stringify([SIMILARITY_JUDGE_ID])],
  input.typescript ? {} : { COUNCIL_EVENT_FILE: plannerEvent });
  const selection = output(draft.stdout, "selection");
  env.COUNCIL_SELECTION = selection;
  const planningEnv = { ...env, COUNCIL_EVENT_FILE: plannerEvent };
  const matrix = input.typescript ? (() => {
    const planned = localCouncil(root, {
      ...planningEnv, EVENT_NAME: "workflow_dispatch", DISPATCH_DATE: DAY, DISPATCH_JUDGES: JSON.stringify([SIMILARITY_JUDGE_ID]),
    }, "night-plan");
    if (!pythonOutput(draft.stdout).equals(planned.stdout)) throw new Error("Similarity selection differs from the original planner");
    const completion = localCouncil(root, planningEnv, "prepare");
    if (completion.stdout.toString() !== "preparation_finished=true\n") throw new Error("Unterminated Similarity preparation");
    const matrix = localCouncil(root, planningEnv, "matrix").stdout;
    if (!matrix.equals(pythonOutput(run(["-m", "utilities.council_matrix"]).stdout))) {
      throw new Error("Similarity matrix differs from the original reader");
    }
    return output(matrix, "matrix");
  })() : (() => {
    run(["-m", "idhazh", "council-prepare", "--run-id", RUN, "--commit", git_sha], { COUNCIL_EVENT_FILE: plannerEvent });
    return output(run(["-m", "utilities.council_matrix"]).stdout, "matrix");
  })();
  if (JSON.parse(matrix).length !== shards) throw new Error("Authored similarity draw did not yield the declared width");
  await sealCouncilReport(root, { ...env, GITHUB_JOB: "draw" });
  const incoming = join(root, BASE, "incoming");
  await cp(join(root, BASE, "outgoing", "planner"), join(incoming, `council-selection-${DAY}`), { recursive: true });
  const clear = async () => {
    await rm(join(root, BASE, "runs", RUN), { recursive: true, force: true });
    await rm(join(root, BASE, "trials", RUN), { recursive: true, force: true });
  };
  await clear();
  const cell = { run_id: RUN, attempt: 1, git_sha, judge_id: SIMILARITY_JUDGE_ID, date: DAY, shard: 0, shards };
  const slots = similaritySlots(cell, paused);
  const shardArgs = ["-m", "idhazh", "council-shard", "--tenant", cell.judge_id,
    "--date", DAY, "--run-id", RUN, "--commit", git_sha, "--shard", "0", "--shards", String(shards)];
  const workerEnv: NodeJS.ProcessEnv = { ...env, COUNCIL_TENANT: cell.judge_id, COUNCIL_DATE: DAY, COUNCIL_SHARD: "0", COUNCIL_SHARDS: String(shards),
    COUNCIL_EVENT_FILE: `${slots.bundle}/${slots.event}`, COUNCIL_RUNS_MODEL: "true", GITHUB_JOB: "judge" };
  const verify = () => {
    if (!input.typescript) return run([...shardArgs, "--verify-only"], workerEnv);
    const admitted = localCouncil(root, workerEnv, "verify-work");
    if (!admitted.stdout.equals(pythonOutput(run([...shardArgs, "--verify-only"]).stdout))) {
      throw new Error("Similarity admission differs from the native verifier");
    }
    return admitted;
  };
  async function preparation() {
    const bundle = join(incoming, `council-selection-${DAY}`, slots.invocation);
    const receipt = await Bun.file(join(bundle, slots.receipt)).json();
    return {
      receipt,
      draw: readPairCsv(await readFile(join(bundle, slots.draw))),
      sampling: await Bun.file(join(bundle, slots.sampling)).json(),
      pool: await Bun.file(join(bundle, slots.pool)).json(),
    };
  }
  async function pythonShard() {
    const child = Bun.spawn(["python", ...shardArgs], { cwd: root, env: workerEnv, stdout: "pipe", stderr: "pipe" });
    const [code, , stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
    if (code !== 0) throw new Error(`Python similarity scoring exited ${code}: ${stderr.slice(-1800)}`);
  }
  async function judged() {
    const base = join(root, slots.bundle, slots.invocation);
    return {
      verdict: readPairCsv(await readFile(join(base, slots.verdict))),
      runner: await readFile(join(base, slots.runner), "utf8"),
      outcome: await readFile(join(base, slots.outcome), "utf8"),
      manifest: await Bun.file(join(base, slots.manifest)).json(),
    };
  }
  async function collect(expected = 0, units = "success", stage = true) {
    if (stage) {
      await sealCouncilReport(root, workerEnv);
      await cp(join(root, slots.bundle), join(incoming, `council-metrics-${cell.judge_id}-${DAY}-0`), { recursive: true });
    }
    await clear();
    run(["-m", "utilities.council_publish", "--run-id", RUN, "--commit", git_sha, "--matrix", matrix,
      "--units-result", units], { COUNCIL_EVENT_FILE: collectorEventFile }, expected);
    const revision = git(root, "--git-dir", origin, "rev-parse", "main");
    const paths = git(root, "--git-dir", origin, "diff", "--name-only", git_sha, revision).split(/\r?\n/).filter(Boolean);
    const threshold = paths.find(path => path.startsWith("state/raw/content-similarity-judge/threshold-history/"));
    const reportEnv: NodeJS.ProcessEnv = {
      ...env, GITHUB_JOB: "save_council_results", COUNCIL_PLANNED_DATE: DAY, COUNCIL_MATRIX: matrix,
      COUNCIL_UNITS_RESULT: units, COUNCIL_PLANNING_RESULT: "success",
      COUNCIL_COLLECTOR_OUTCOME: expected === 0 ? "success" : "failure",
      COUNCIL_COLLECTOR_EXIT: String(expected), COUNCIL_COLLECTOR_FILE_OWNED: "true",
    };
    return { revision, paths, threshold, reportEnv };
  }
  return { root, origin, cell, matrix, slots, workerEnv, verify, pythonShard, judged, collect, preparation };
}
