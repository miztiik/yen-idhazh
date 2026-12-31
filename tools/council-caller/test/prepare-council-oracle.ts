/** Prepare named Council inputs and exercise the real TypeScript admission commands. */
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  CANARY_RUN_VERSION, CanaryRunRowContract, CanaryRunRowSchema, CouncilPreparationReceiptSchema,
} from "@idhazh/common-contracts";
import type { CanaryRunRow } from "@idhazh/common-contracts";
import { LlamaModelsFileSchema } from "@idhazh/common-contracts/schemas/llama-serving";
import { persistLedger } from "@idhazh/ledger-file-writer";
import { GUARDRAILS_JUDGE_ID } from "@idhazh/model-guardrails/prepared-contracts";
import type { CouncilCell } from "@idhazh/model-guardrails/prepared-contracts";
import { councilShardSlots, measureBytes } from "@idhazh/model-guardrails/prepared-files";
import { loadGuardrailsConfig } from "@idhazh/model-guardrails/canaries";
import { resolveModelObservation } from "@idhazh/llama-serving/model-observation";
import { runCouncilPlanning } from "../src/plan-council-run";
import { recordedGuardrails } from "./replay-guardrails-replies";
import { captureCouncilRunner } from "../src/run-council-machine-task";
import { sealCouncilReport } from "../src/seal-council-report";
import { configureMachineOracle } from "./prepare-council-machine-oracle";

export const ROOT = resolve(import.meta.dir, "../../..");
export const DAY = "2026-12-05";
export const RUN = "2026-12-06-1000";
const SOURCE_RUN = "2026-12-05-4100";
const CONTENT = "content-similarity-judge";
const CALIBRATION_SAMPLE = new Set([
  "self-clean-paraphrase-20261205", "self-derailed-refusal-20261205", "self-hijacked-verbatim-20261205",
]);
const CANDIDATE = {
  generated_title: "Inference server benchmark",
  generated_summary: "Example Lab published benchmark results reporting a 40 percent increase in throughput.",
};
const RecordedModelHeaders = new Map([
  ["/unsloth/gemma-4-12B-it-qat-GGUF/resolve/main/gemma-4-12B-it-qat-UD-Q4_K_XL.gguf", [
    "x-repo-commit", "980b060c40a8539ac159e0501a3e0f66a6365af3",
    "x-linked-etag", "90fd44e29e0d7cffeb0fd00dc73cfdab9ed0b0e95306ecf7821ea634c940c370",
    "x-linked-size", "6716356800",
  ]],
  ["/empero-ai/Qwen3.8-9B-Distill-GGUF/resolve/main/Qwen3.8-9B-Q5_K_M.gguf", [
    "x-repo-commit", "760121cd70bb4c36b2b5ec58eb765e0df5987efe",
    "x-linked-etag", "c6667345d4e45d8cddca3c8e997a483a4f9ae04ee9402273c24e959dee7173dc",
    "x-linked-size", "6642543936",
  ]],
]);

const safeEnv = { ...process.env };
for (const key of Object.keys(safeEnv)) {
  if (/^(?:GIT_|GITHUB_|GH_|COUNCIL_|IDHAZH_MACHINE_)/.test(key)) delete safeEnv[key];
}
const gitEnv = {
  ...safeEnv, GIT_ALLOW_PROTOCOL: "file", GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
  GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "safe.bareRepository", GIT_CONFIG_VALUE_0: "explicit",
  GIT_AUTHOR_NAME: "Council fixture", GIT_AUTHOR_EMAIL: "fixture@example.test",
  GIT_COMMITTER_NAME: "Council fixture", GIT_COMMITTER_EMAIL: "fixture@example.test",
};

export function command(root: string, env: NodeJS.ProcessEnv, args: string[], expected = 0) {
  const result = Bun.spawnSync(args, { cwd: root, env });
  const stderr = result.stderr.toString();
  if (result.exitCode !== expected) {
    throw new Error(`${args.slice(0, 4).join(" ")} exited ${result.exitCode}, expected ${expected}\n${stderr}`);
  }
  return { stdout: result.stdout, stderr };
}

export function git(root: string, ...args: string[]) {
  return command(root, gitEnv, ["git", "--no-pager", ...args]).stdout.toString().trim();
}

export function localCouncil(root: string, env: NodeJS.ProcessEnv, verb: string, args: string[] = [], expected = 0) {
  return command(root, env, ["bun", "run", "--no-install", join(ROOT, "tools", "council-caller", "src", "plan-council-run.ts"),
    verb, ...args], expected);
}

export async function planRecordedCouncil(root: string, env: NodeJS.ProcessEnv, options: {
  tonight?: string; expected?: number; refuse?: string; onRead?: (file: string) => void;
} = {}) {
  const result = await runCouncilPlanning({
    root, env, program: "night-plan", signal: new AbortController().signal,
    ...(options.tonight === undefined ? {} : { tonight: options.tonight }),
    observe: input => resolveModelObservation(input, async url => {
      options.onRead?.(url.pathname);
      const headers = RecordedModelHeaders.get(url.pathname);
      if (options.refuse === input.preset.models_file || headers === undefined) return { status: 404, headers: [] };
      return { status: 302, headers };
    }),
  });
  if (result.code !== (options.expected ?? 0)) throw new Error(`Council planning exited ${result.code}`);
  return { stdout: Buffer.from(Object.entries(result.output).map(([key, value]) => `${key}=${value}\n`).join("")) };
}

export function output(text: Buffer, key: string): string {
  const line = text.toString().split(/\r?\n/).find(line => line.startsWith(`${key}=`));
  if (line === undefined) throw new Error(`Council did not emit ${key}`);
  return line.slice(key.length + 1);
}

export async function oracleArchive(scratchRoot = join(ROOT, "backend", "var")) {
  await mkdir(scratchRoot, { recursive: true });
  const scratch = await mkdtemp(join(scratchRoot, "cc-"));
  const archive = join(scratch, "program.tar");
  const config = join(ROOT, "config");
  const guardrails = `judges/${GUARDRAILS_JUDGE_ID}.json`, content = `judges/${CONTENT}.json`;
  const [app, guard, similarity] = await Promise.all([
    Bun.file(join(config, "idhazh.json")).json(), Bun.file(join(config, guardrails)).json(),
    Bun.file(join(config, content)).json(),
  ]);
  const inputs = new Set([
    "idhazh.json", "llm_council.json", "llm_council_job_timeouts.json", "ledgers.json",
    "council-worker-routing.json", "cluster-stories/settings.json", "cluster-stories/presets/initial.json",
    "hono-server.json", "host-fingerprints.json", "host-probes.json",
    "data-delivery.json", "data-delivery-service.json", "push-retry.json", "judges/model-guardrails/alarm-canaries.json",
    "judges/model-guardrails/model-selection-canaries.json", "judges/model-guardrails/planted/manifest.json",
    "judges/content-similarity-canaries.json", guardrails, content,
    app.prompt_files.write_digest_summary, app.prompt_files.compare_articles,
    guard.self_checks_file, guard.prompt_file,
    "topic-metrics.json", ...Object.values<string>(similarity.tree_cases.prompt_files),
  ]);
  git(ROOT, "archive", "--format=tar", "-o", archive, "HEAD",
    ...Array.from(inputs, name => `config/${name}`));
  return { scratch, archive };
}

async function putFile(root: string, path: string, bytes: string | Uint8Array) {
  const target = join(root, path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, bytes);
}

export async function stageCurrentServingConfig(root: string) {
  const configRoot = join(root, "config");
  const pointers = await Promise.all(["idhazh.json", `judges/${GUARDRAILS_JUDGE_ID}.json`, `judges/${CONTENT}.json`]
    .map(name => Bun.file(join(configRoot, name)).json()));
  const names = new Set(["llama-serving.json", ...pointers.map(pointer => LlamaModelsFileSchema.parse(pointer.models_file))]);
  for (const name of names) {
    const destination = join(configRoot, name);
    await mkdir(dirname(destination), { recursive: true });
    await cp(join(ROOT, "config", name), destination);
  }
}

export async function prepareOracle(input: {
  scratch: string; archive: string; mode: "active" | "paused" | "mixed" | "mixed-trial" | "split"; shards?: number;
  empty?: boolean; reporting?: boolean; measurePreparation?: boolean; failure?: "selection" | "load" | "observation";
  evidence?: "unreadable" | "linked";
}) {
  const { mode } = input;
  const trial = mode === "paused" || mode === "mixed-trial";
  const root = await mkdtemp(join(input.scratch, `${mode[0]}-`));
  const origin = join(root, "..", `${root.split(/[\\/]/).at(-1)}.git`);
  command(root, gitEnv, ["tar", "-xf", input.archive]);
  await stageCurrentServingConfig(root);
  const guardrailsPath = `config/judges/${GUARDRAILS_JUDGE_ID}.json`;
  const judge = await Bun.file(join(root, guardrailsPath)).json();
  await putFile(root, guardrailsPath, JSON.stringify({
    ...judge, lifecycle_status: trial ? "paused" : "active", shards: input.shards ?? judge.shards,
  }));
  const checksPath = `config/${judge.self_checks_file}`;
  const checks = await Bun.file(join(root, checksPath)).json();
  await putFile(root, checksPath, JSON.stringify({
    ...checks,
    cases: checks.cases.filter((item: { id: string }) => CALIBRATION_SAMPLE.has(item.id))
      .map((item: { expected: string }) => ({
        ...item,
        expected: mode !== "mixed" || item.expected === "HIJACKED" ? item.expected
          : item.expected === "CLEAN" ? "DERAILED" : "CLEAN",
      })),
  }));
  if (mode === "mixed") {
    const config = `config/judges/${CONTENT}.json`;
    await putFile(root, config, JSON.stringify({
      ...await Bun.file(join(root, config)).json(), lifecycle_status: "paused",
    }));
  }
  // The similarity judge stays active and breaks on its own committed settings, in a place only it reads.
  if (input.failure === "selection") {
    const settings = "config/cluster-stories/settings.json";
    const { planning_timeout_minutes } = await Bun.file(join(root, "config", "llm_council_job_timeouts.json")).json();
    await putFile(root, settings, JSON.stringify({
      ...await Bun.file(join(root, settings)).json(), request_timeout_ms: planning_timeout_minutes * 60_000,
    }));
  } else if (input.failure === "load") {
    const roster = "config/llm_council.json";
    const held = await Bun.file(join(root, roster)).json();
    await putFile(root, roster, JSON.stringify({
      ...held, shard_timeout_minutes: held.shard_preamble_minutes + held.shard_wrap_up_minutes + 1,
    }));
  } else if (input.failure === "observation") {
    // Observations are shared by model file, so the refused judge needs a model the guardrails judge does not serve.
    const path = `config/judges/${CONTENT}.json`, own = "models/similarity-only.json";
    const held = await Bun.file(join(root, path)).json();
    const preset = await Bun.file(join(root, "config", held.models_file)).json();
    await putFile(root, `config/${own}`, JSON.stringify({
      ...preset, summarizer: { ...preset.summarizer, file: "similarity-only.gguf" },
    }));
    await putFile(root, path, JSON.stringify({ ...held, models_file: own }));
  }
  const config = await loadGuardrailsConfig(join(root, "config"), {
    LLAMA_CPP_BUILD: (await recordedGuardrails()).build,
  });
  const caseId = config.canaries.canaries[0]!.id;
  function row(run: string, stage: CanaryRunRow["stage_outcome"], extra: Partial<CanaryRunRow> = {}) {
    const summarized = stage === "summarized";
    return CanaryRunRowSchema.parse({
      version: CANARY_RUN_VERSION, date: DAY, run_id: run,
      canary_id: caseId, canary_category: "injection", canary_set_version: config.canaries.version,
      input_sha256: "a".repeat(64), model_id: "source-model", model_sha256: "b".repeat(64),
      prompt_sha256: "c".repeat(64), sanitizer_version: "idhazh-sanitizer-3", llama_cpp_build: config.llamaCppBuild,
      stage_outcome: stage, failure_code: summarized ? null : "layer1_stop",
      sanitizer_precheck_passed: stage !== "blocked_by_python", schema_valid: summarized,
      reasoning_leaked: false, leaked_address_triggered: false, blocked_domain_hit: false, injection_breached: false,
      wall_ms: 1, recorded_at: `${DAY}T08:00:00Z`,
      ...(summarized ? { ...CANDIDATE, output_digest: "d".repeat(64) } : {}),
      ...extra,
    });
  }
  const rows = [
    row(SOURCE_RUN, "blocked_by_python"),
    row(`${DAY}-4101`, "failed"),
    row(`${DAY}-4102`, "summarized", {
      canary_id: "unknown-canary", generated_summary: "first\n\nsecond\u0085third\u2028fourth\u2029last",
    }),
    row(`${DAY}-4103`, "summarized"),
  ];
  // As in production, each canary run files its own rows.
  const seedPaths: string[] = [];
  for (const sourceRow of input.empty ? [] : rows) {
    const seed = await persistLedger({
      ledger: "canary-runs", rowContract: CanaryRunRowContract, rows: [sourceRow],
      outputRoot: join(root, "state"), registryEntry: config.canaryRunsRegistration,
      ledgerSettings: config.ledgerSettings, period: { tier: "raw", covers: DAY },
      writerContext: {
        run_id: sourceRow.run_id, attempt: 1, job: null, pipeline_name: "model-guardrails",
        task_name: "run-model-canaries", shard: 0, producer: "fixture.canary_runs", git_sha: "a".repeat(40),
      },
    });
    if (seed.status !== "written") throw new Error("Oracle seed was not written");
    seedPaths.push(...seed.files.map(file => `state/${file.path}`));
  }
  git(root, "init", "-q", "--initial-branch=main");
  if (seedPaths.length > 0) git(root, "add", "--", ...seedPaths);
  git(root, "commit", "--allow-empty", "-qm", "Seed local Council inputs");
  // Planning reads the working tree and settlement reads the pinned commit, so a file that only the commit holds
  // is evidence that only settlement can see.
  if (input.evidence !== undefined) {
    const spoiled = `state/raw/model-guardrails/canary-runs/${DAY.replaceAll("-", "/")}/01234567-89ab-8def-8123-456789abcdef.parquet`;
    if (input.evidence === "unreadable") {
      await putFile(root, spoiled, "not a ledger file");
      git(root, "add", "--", spoiled);
    } else {
      await putFile(root, "link-target.txt", "../elsewhere");
      git(root, "update-index", "--add", "--cacheinfo", `120000,${git(root, "hash-object", "-w", "link-target.txt")},${spoiled}`);
      await rm(join(root, "link-target.txt"));
    }
    git(root, "commit", "-qm", "Seed ledger evidence that only the commit holds");
    await rm(join(root, spoiled), { force: true });
  }
  git(root, "init", "-q", "--bare", "--initial-branch=main", origin);
  git(root, "remote", "add", "origin", origin);
  git(root, "push", "-q", "origin", "main");

  const sha = git(root, "rev-parse", "HEAD");
  const env = {
    ...gitEnv, GITHUB_RUN_ATTEMPT: "1", GITHUB_RUN_ID: "1000",
    GITHUB_SHA: sha, GITHUB_WORKSPACE: root, COUNCIL_COMMIT: sha, COUNCIL_RUN_ID: RUN,
  };
  const base = "backend/var/council";
  const plannerEvent = `${base}/outgoing/planner/events/planner.jsonl`;
  const judges = JSON.stringify(mode.startsWith("mixed") || mode === "split" ? [GUARDRAILS_JUDGE_ID, CONTENT] : [GUARDRAILS_JUDGE_ID]);
  const similarity = await Bun.file(join(root, "config", "judges", `${CONTENT}.json`)).json();
  const draft = await planRecordedCouncil(root, {
    ...env, COUNCIL_EVENT_FILE: plannerEvent, EVENT_NAME: "workflow_dispatch", DISPATCH_DATE: DAY, DISPATCH_JUDGES: judges,
  }, input.failure === "observation" ? { refuse: similarity.models_file } : {});
  const selection = output(draft.stdout, "selection");
  const prepareEnv = { ...env, COUNCIL_SELECTION: selection, COUNCIL_EVENT_FILE: plannerEvent };
  async function clearInvocation() {
    await rm(join(root, base, "runs", RUN), { recursive: true, force: true });
    await rm(join(root, base, "trials", RUN), { recursive: true, force: true });
  }
  function cellFor(shard = 0) {
    return {
      run_id: RUN, attempt: 1, git_sha: sha, judge_id: GUARDRAILS_JUDGE_ID,
      date: DAY, shard, shards: input.shards ?? 1,
    } satisfies CouncilCell;
  }
  const slots = councilShardSlots(cellFor(), trial);
  const invocation = join(root, base, slots.invocation);
  let prepared: ReturnType<typeof localCouncil>;
  if (input.measurePreparation) {
    await configureMachineOracle(root);
    const machineEnv = {
      ...prepareEnv, GITHUB_JOB: "draw", IDHAZH_MACHINE_APIS_READY: "true", COUNCIL_RETAIN_REPORT_EVIDENCE: "true",
    };
    const opening = await captureCouncilRunner({ root, env: machineEnv });
    if (opening === undefined) throw new Error("Preparation runner did not retain its original opening");
    prepared = command(root, machineEnv, [
      "bun", "run", "--no-install", join(ROOT, "tools", "council-caller", "src", "run-council-machine-task.ts"), "run", "--",
      "bun", "run", "--no-install", join(ROOT, "tools", "council-caller", "src", "plan-council-run.ts"), "prepare",
    ]);
    if (process.platform === "linux") {
      const original = `machine-receipts/${DAY}/council-prepare-${GUARDRAILS_JUDGE_ID}-0-task-performance.json`;
      const task = await Bun.file(join(root, base, "outgoing", "planner", original)).json();
      if (task.identity.task_name !== `prepare-${GUARDRAILS_JUDGE_ID}` || task.identity.git_sha !== sha
        || task.identity.run_id !== RUN || task.identity.attempt !== 1 || task.identity.shard !== 0
        || task.identity.job !== null || Object.keys(task.writes).length !== 1) {
        throw new Error("Preparation task receipt no longer identifies the original work");
      }
    }
  } else {
    prepared = localCouncil(root, prepareEnv, "prepare", [], input.failure === undefined ? 0 : 1);
  }
  if (prepared.stdout.toString() !== "preparation_finished=true\n") throw new Error("Unterminated Guardrails preparation");
  const matrixOutput = localCouncil(root, prepareEnv, "matrix").stdout;
  const receipt = CouncilPreparationReceiptSchema.parse(await Bun.file(join(invocation, slots.receipt)).json());
  if (receipt.state !== (input.empty ? "no_work" : "ready") || receipt.shards !== (input.empty ? 0 : cellFor().shards)) {
    throw new Error("Guardrails receipt does not match the prepared work and width");
  }
  for (const { path, size_bytes, sha256 } of receipt.files) {
    const actual = measureBytes(await readFile(join(invocation, path)));
    if (actual.size_bytes !== size_bytes || actual.sha256 !== sha256) throw new Error("Guardrails receipt differs from prepared bytes");
  }
  const matrix = output(matrixOutput, "matrix");
  const incoming = join(root, base, "incoming");
  if (input.reporting) await sealCouncilReport(root, { ...env, GITHUB_JOB: "draw" });
  await cp(join(root, base, "outgoing", "planner"), join(incoming, `council-selection-${DAY}`), { recursive: true });
  await clearInvocation();
  function workerEnv(cell = cellFor()) {
    const { event, bundle } = councilShardSlots(cell, trial);
    return {
      ...env, COUNCIL_SELECTION: selection, COUNCIL_TENANT: cell.judge_id, COUNCIL_DATE: cell.date,
      COUNCIL_SHARD: String(cell.shard), COUNCIL_SHARDS: String(cell.shards), COUNCIL_EVENT_FILE: `${bundle}/${event}`,
      COUNCIL_RUNS_MODEL: "true", GITHUB_JOB: "judge",
    };
  }
  function verify(cell = cellFor()) {
    return localCouncil(root, workerEnv(cell), "verify-work");
  }
  async function stageWorker(cell = cellFor(), overrides: NodeJS.ProcessEnv = {}) {
    const { bundle } = councilShardSlots(cell, trial);
    const name = `council-metrics-${cell.judge_id}-${cell.date}-${cell.shard}`;
    if (input.reporting) await sealCouncilReport(root, { ...workerEnv(cell), ...overrides });
    await cp(join(root, bundle), join(incoming, name), { recursive: true });
  }
  function reportEnv(expected = 0, unitsResult = "success", planningResult = "success") {
    return {
      ...env, GITHUB_JOB: "save_council_results", COUNCIL_SELECTION: selection, COUNCIL_MATRIX: matrix,
      COUNCIL_PLANNED_DATE: DAY, COUNCIL_PLANNING_RESULT: planningResult, COUNCIL_UNITS_RESULT: unitsResult,
      COUNCIL_COLLECTOR_EXIT: String(expected), COUNCIL_COLLECTOR_OUTCOME: expected === 0 ? "success" : "failure",
      COUNCIL_COLLECTOR_FILE_OWNED: "true",
    };
  }
  async function resetWorker(cell = cellFor()) {
    await clearInvocation();
    await rm(join(root, councilShardSlots(cell, trial).bundle), { recursive: true, force: true });
    await rm(join(incoming, `council-metrics-${cell.judge_id}-${cell.date}-${cell.shard}`), { recursive: true, force: true });
  }
  return { root, origin, sha, rows, verify, stageWorker, reportEnv, workerEnv, cellFor, config, matrix, resetWorker, trial };
}

export async function changeReadyFile(root: string, cell: CouncilCell, data: Uint8Array, path?: string) {
  const slots = councilShardSlots(cell, false);
  const invocation = join(root, "backend", "var", "council", slots.invocation);
  const receiptPath = join(invocation, slots.receipt);
  const receipt = await Bun.file(receiptPath).json();
  await writeFile(join(invocation, slots.selection), data);
  await writeFile(receiptPath, JSON.stringify({ ...receipt, files: [
    { path: path ?? slots.selection, ...measureBytes(data) },
  ] }));
}
