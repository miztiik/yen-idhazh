/** Prepare operator-authored pairs with the Council caller and a file-only origin. */
import { cp, link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import { SIMILARITY_JUDGE_ID } from "@idhazh/content-similarity-judge/contracts";
import { readPairCsv, similaritySlots } from "@idhazh/content-similarity-judge/prepared";
import { GUARDRAILS_JUDGE_ID } from "@idhazh/model-guardrails/prepared-contracts";
import { measureBytes } from "@idhazh/serve-pipeline-apis/council-files";
import { RecipeIdentity } from "../../../services/content-similarity-judge/src/declare-cluster-draw";
import { sealCouncilReport } from "../src/seal-council-report";
import { command, DAY, git, localCouncil, oracleArchive, output, planRecordedCouncil, ROOT, RUN, stageCurrentServingConfig } from "./prepare-council-oracle";
import { reserveLoopbackPorts } from "./reserve-loopback-ports";

const BASE = "backend/var/council";
const DAY_PATH = `frontend/public/digest/${DAY.replaceAll("-", "/")}/digest.json`;
const JUDGE = `config/judges/${SIMILARITY_JUDGE_ID}.json`;
const CANARIES = "config/judges/content-similarity-canaries.json";
const CLUSTER_SETTINGS = "config/cluster-stories/settings.json";
const CLUSTER_RECIPE = "config/cluster-stories/presets/initial.json";
const at = `${DAY}T06:00:00Z`;

export const ownedSimilarityArchive = () => oracleArchive(join(ROOT, "backend", "var"));

function operatorDay(useIdenticalStory: boolean) {
  const stories = [
    { title: "Ferry service resumes", summary: "The ferry between Alder and Bay Harbor resumed on Friday after the damaged berth reopened." },
    { title: "Harbor berth reopens", summary: "Passengers rode the Alder to Bay Harbor ferry on Friday for the first time since repairs closed the berth." },
    { title: "Village establishes night market", summary: "A market in Riverton began serving dinner under the clock tower on Friday. It will be open twice a week." },
  ];
  const items = stories.map((story, index) => ({
    ...(useIdenticalStory && index === 1 ? stories[0]! : story),
    item_id: `world-0${index + 1}`, vertical: "world", source_url: `https://wire${index + 1}.test/news`,
    source_id: `wire-${index + 1}`, source_name: `Paper ${index + 1}`, band: "high", rank_score: 1,
    introduced_by_run: 1, published_at: at, time_source: "feed",
  }));
  return {
    version: "2026-12-03", date: DAY, generated_at: at, partial: false,
    items_planned: items.length, items_failed: 0,
    runs: [{ n: 1, at, items_added: items.length }],
    verticals: [{ id: "world", display_name: "World", count: items.length }],
    items,
  };
}

async function stageOracleEncoder(root: string) {
  const location = (path: string) => new RegExp(`^config/${path}/[a-z0-9-]+\\.json$`);
  const recipeFile = z.object({ recipe_file: z.string().regex(location("cluster-stories/presets")) })
    .parse(await Bun.file(join(ROOT, CLUSTER_SETTINGS)).json()).recipe_file;
  const preset = z.object({ encoder_preset_file: z.string().regex(location("text-encoder/presets")) })
    .parse(await Bun.file(join(ROOT, recipeFile)).json()).encoder_preset_file;
  const raw = await readFile(join(ROOT, preset));
  const { assets, ...model } = z.object({
    ...RecipeIdentity.shape.encoder.omit({ preset_sha256: true }).shape,
    assets: z.array(z.object({ path: z.enum([
      "config.json", "tokenizer.json", "tokenizer_config.json", "onnx/model.onnx", "onnx/model.onnx_data",
    ]) })),
  }).parse(JSON.parse(raw.toString("utf8")));
  const identity = { ...model, preset_sha256: measureBytes(raw).sha256 };
  for (const path of [CLUSTER_SETTINGS, recipeFile, "config/text-encoder/settings.json", preset]) {
    const target = join(root, path);
    await mkdir(dirname(target), { recursive: true });
    await cp(join(ROOT, path), target);
  }
  for (const { path } of assets) {
    const relative = join("backend", "var", "text-encoder", identity.preset_sha256, path);
    const target = join(root, relative);
    await mkdir(dirname(target), { recursive: true });
    await link(join(ROOT, relative), target);
  }
  return identity;
}

export async function prepareSimilarityOracle(input: {
  directory: Awaited<ReturnType<typeof oracleArchive>>; nativeOrigin: string; paused?: boolean;
  configuredWidth?: boolean; flatPlanner?: boolean; brokenShutdown?: boolean; sibling?: boolean;
  /** Writes more committed history into the private checkout and returns the paths it wrote. */
  seed?: (root: string) => Promise<string[]>;
}) {
  const { directory, nativeOrigin, paused = false } = input;
  const root = await mkdtemp(join(directory.scratch, "sim-"));
  const origin = `${root}.git`;
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(?:GIT_|GITHUB_|GH_|COUNCIL_|IDHAZH_MACHINE_)/.test(key)) delete env[key];
  }
  command(root, env, ["tar", "-xf", directory.archive]);
  await stageCurrentServingConfig(root);
  await symlink(join(ROOT, "services"), join(root, "services"), process.platform === "win32" ? "junction" : "dir");
  const encoder = await stageOracleEncoder(root);
  const configObject = z.record(z.string(), z.unknown());
  const edit = async (relative: string, update: (value: Record<string, unknown>) => object) => {
    const file = join(root, relative);
    await writeFile(file, JSON.stringify(update(configObject.parse(await Bun.file(file).json()))));
  };
  await edit("config/idhazh.json", value => ({
    ...value, model_server: { ...configObject.parse(value.model_server), base_url: nativeOrigin },
    observability: { ...configObject.parse(value.observability),
      host_fingerprint_placement_enabled: false, host_fingerprint_bandwidth_jobs: [] },
  }));
  if (!input.configuredWidth) {
    await edit("config/llm_council.json", value => ({ ...value, shards: 1 }));
    // One shard carries the whole draw, so plan one that fits its clock.
    await edit(CLUSTER_RECIPE, value => ({ ...value, draw: { ...configObject.parse(value.draw), pair_budget: 20 } }));
  }
  const { shards } = z.object({ shards: z.int().positive() }).parse(await Bun.file(join(root, "config", "llm_council.json")).json());
  await edit(JUDGE, value => ({
    ...value, lifecycle_status: paused ? "paused" : "active",
  }));
  await edit(CANARIES, value => ({
    ...value, pairs: z.array(z.looseObject({ kind: z.string() })).parse(value.pairs)
      .filter((pair, index, pairs) => pairs.slice(0, index).filter(other => other.kind === pair.kind).length < 2),
  }));
  const reserved = await reserveLoopbackPorts(4);
  try {
    const [clusterPort, ...groupPorts] = reserved.ports;
    await edit(CLUSTER_SETTINGS, value => {
      const host = configObject.parse(value.host);
      return { ...value, host: {
        ...host, ...(input.brokenShutdown ? { shutdown_timeout_ms: 1 } : {}),
        listener: { ...configObject.parse(host.listener), port: clusterPort },
      } };
    });
    const selectedSettings = await Bun.file(join(ROOT, "config", "hono-server.json")).json();
    for (const [index, group] of ["similarity-judge", "machine", "text-encoder"].entries()) {
      selectedSettings.listeners[group].port = groupPorts[index];
    }
    await writeFile(join(root, "config", "hono-server.json"), JSON.stringify(selectedSettings));
  } finally { await reserved.release(); }
  await mkdir(dirname(join(root, DAY_PATH)), { recursive: true });
  await writeFile(join(root, DAY_PATH), JSON.stringify(operatorDay(input.configuredWidth === true)));
  git(root, "init", "-q", "--initial-branch=main");
  git(root, "add", "--", DAY_PATH, ...await input.seed?.(root) ?? []);
  git(root, "commit", "-qm", "Seed private similarity comparison");
  git(root, "init", "-q", "--bare", "--initial-branch=main", origin);
  git(root, "remote", "add", "origin", origin);
  git(root, "push", "-q", "origin", "main");

  const git_sha = git(root, "rev-parse", "HEAD");
  Object.assign(env, {
    GITHUB_RUN_ATTEMPT: "1", GITHUB_RUN_ID: "1000", GITHUB_SHA: git_sha,
    GITHUB_WORKSPACE: root, COUNCIL_COMMIT: git_sha, COUNCIL_RUN_ID: RUN,
    GIT_ALLOW_PROTOCOL: "file", GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
    GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "safe.bareRepository", GIT_CONFIG_VALUE_0: "explicit",
    GIT_AUTHOR_NAME: "Council fixture", GIT_AUTHOR_EMAIL: "fixture@example.test",
    GIT_COMMITTER_NAME: "Council fixture", GIT_COMMITTER_EMAIL: "fixture@example.test",
    IDHAZH_COUNCIL_ENCODER_READY: "true",
  });
  const plannerEvent = `${BASE}/outgoing/planner/events/planner.jsonl`;
  const planned = await planRecordedCouncil(root, {
    ...env, COUNCIL_EVENT_FILE: plannerEvent, EVENT_NAME: "workflow_dispatch",
    DISPATCH_DATE: DAY, DISPATCH_JUDGES: JSON.stringify([SIMILARITY_JUDGE_ID, ...(input.sibling ? [GUARDRAILS_JUDGE_ID] : [])]),
  });
  env.COUNCIL_SELECTION = output(planned.stdout, "selection");
  const planningEnv = { ...env, COUNCIL_EVENT_FILE: plannerEvent };
  const completion = localCouncil(root, planningEnv, "prepare", [], input.brokenShutdown ? 1 : 0);
  if (completion.stdout.toString() !== "preparation_finished=true\n") throw new Error("Unterminated Similarity preparation");
  const matrix = output(localCouncil(root, planningEnv, "matrix").stdout, "matrix");
  if (JSON.parse(matrix).length !== shards) throw new Error("Authored similarity draw did not yield the declared width");
  await sealCouncilReport(root, { ...env, GITHUB_JOB: "draw" });
  const incoming = join(root, BASE, "incoming");
  const planner = input.flatPlanner ? incoming : join(incoming, `council-selection-${DAY}`);
  await cp(join(root, BASE, "outgoing", "planner"), planner, { recursive: true });
  const clear = async () => {
    await rm(join(root, BASE, "runs", RUN), { recursive: true, force: true });
    await rm(join(root, BASE, "trials", RUN), { recursive: true, force: true });
  };
  await clear();
  const cell = { run_id: RUN, attempt: 1, git_sha, judge_id: SIMILARITY_JUDGE_ID, date: DAY, shard: 0, shards };
  const slots = similaritySlots(cell, paused);
  const workerEnv: NodeJS.ProcessEnv = { ...env, COUNCIL_TENANT: cell.judge_id, COUNCIL_DATE: DAY, COUNCIL_SHARD: "0", COUNCIL_SHARDS: String(shards),
    COUNCIL_EVENT_FILE: `${slots.bundle}/${slots.event}`, COUNCIL_RUNS_MODEL: "true", GITHUB_JOB: "judge" };
  const verify = () => localCouncil(root, workerEnv, "verify-work");
  async function preparation() {
    const bundle = join(planner, slots.invocation);
    const receipt = await Bun.file(join(bundle, slots.receipt)).json();
    return {
      receipt,
      draw: readPairCsv(await readFile(join(bundle, slots.draw))),
      sampling: await Bun.file(join(bundle, slots.sampling)).json(),
      pool: await Bun.file(join(bundle, slots.pool)).json(),
    };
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
  async function stageWorker() {
    await sealCouncilReport(root, workerEnv);
    await cp(join(root, slots.bundle), join(incoming, `council-metrics-${cell.judge_id}-${DAY}-0`), { recursive: true });
  }
  function reportEnv(expected = 0, units = "success"): NodeJS.ProcessEnv {
    return {
      ...env, GITHUB_JOB: "save_council_results", COUNCIL_PLANNED_DATE: DAY, COUNCIL_MATRIX: matrix,
      COUNCIL_UNITS_RESULT: units, COUNCIL_PLANNING_RESULT: "success",
      COUNCIL_COLLECTOR_OUTCOME: expected === 0 ? "success" : "failure",
      COUNCIL_COLLECTOR_EXIT: String(expected), COUNCIL_COLLECTOR_FILE_OWNED: "true",
    };
  }
  return { root, cell, encoder, matrix, slots, workerEnv, verify, judged, stageWorker, reportEnv, preparation };
}
