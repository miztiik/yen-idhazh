/** Run the unchanged Council CLI in a disposable repository with a file-only bare origin. */
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  CANARY_RUN_VERSION, CanaryRunRowContract, CanaryRunRowSchema, CouncilPreparationReceiptSchema,
} from "@idhazh/common-contracts";
import type { CanaryRunRow } from "@idhazh/common-contracts";
import { persistLedger } from "@idhazh/ledger-file-writer";
import { GUARDRAILS_JUDGE_ID } from "@idhazh/model-guardrails/prepared-contracts";
import type { CouncilCell } from "@idhazh/model-guardrails/prepared-contracts";
import { councilShardSlots, measureBytes } from "@idhazh/model-guardrails/prepared-files";
import { loadGuardrailsConfig } from "@idhazh/model-guardrails/canaries";
import { collectorEventFile } from "../src/council-report-slots";
import { captureCouncilRunner, runCouncilMachineTask } from "../src/run-council-machine-task";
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

export const pythonOutput = (bytes: Buffer) =>
  process.platform === "win32" ? Buffer.from(bytes.toString().replaceAll("\r\n", "\n")) : bytes;

function output(text: Buffer, key: string): string {
  const line = text.toString().split(/\r?\n/).find(line => line.startsWith(`${key}=`));
  if (line === undefined) throw new Error(`Python did not emit ${key}`);
  return line.slice(key.length + 1);
}

export async function oracleArchive() {
  const scratch = await mkdtemp(join(tmpdir(), "cc-"));
  const archive = join(scratch, "program.tar");
  // Materialize the named program and configuration at the tested revision, not repository data.
  git(ROOT, "archive", "--format=tar", "-o", archive, "HEAD", "backend/idhazh", "backend/utilities", "config");
  return { scratch, archive };
}

async function putFile(root: string, path: string, bytes: string | Uint8Array) {
  const target = join(root, path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, bytes);
}

export async function prepareOracle(input: {
  scratch: string; archive: string; mode: "active" | "paused" | "mixed" | "mixed-trial"; shards?: number;
  empty?: boolean; reporting?: boolean; measurePreparation?: boolean;
}) {
  const { mode } = input;
  const trial = mode === "paused" || mode === "mixed-trial";
  const root = await mkdtemp(join(input.scratch, `${mode[0]}-`));
  const origin = join(root, "..", `${root.split(/[\\/]/).at(-1)}.git`);
  command(root, gitEnv, ["tar", "-xf", input.archive]);
  await putFile(root, "config/council-worker-routing.json", await readFile(join(ROOT, "config", "council-worker-routing.json")));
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
  const config = await loadGuardrailsConfig(join(root, "config"));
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
      reasoning_leaked: false, leaked_address_triggered: false, blocked_domain_hit: false,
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
  const seed = input.empty ? undefined : await persistLedger({
    ledger: "canary-runs", rowContract: CanaryRunRowContract, rows,
    outputRoot: join(root, "state"), registryEntry: config.canaryRunsRegistration,
    ledgerSettings: config.ledgerSettings, period: { tier: "raw", covers: DAY },
    writerContext: {
      run_id: SOURCE_RUN, attempt: 1, job: null, pipeline_name: "model-guardrails",
      task_name: "run-model-canaries", shard: 0, producer: "fixture.canary_runs", git_sha: "a".repeat(40),
    },
  });
  git(root, "init", "-q", "--initial-branch=main");
  if (seed !== undefined) {
    if (seed.status !== "written") throw new Error("Oracle seed was not written");
    git(root, "add", "--", ...seed.files.map(file => `state/${file.path}`));
  }
  git(root, "commit", "--allow-empty", "-qm", "Seed local Council inputs");
  git(root, "init", "-q", "--bare", "--initial-branch=main", origin);
  git(root, "remote", "add", "origin", origin);
  git(root, "push", "-q", "origin", "main");

  const sha = git(root, "rev-parse", "HEAD");
  const env = {
    ...gitEnv, PYTHONPATH: join(root, "backend"), GITHUB_RUN_ATTEMPT: "1", GITHUB_RUN_ID: "1000",
    GITHUB_SHA: sha, GITHUB_WORKSPACE: root, COUNCIL_COMMIT: sha, COUNCIL_RUN_ID: RUN,
  };
  const python = (args: string[], overrides: NodeJS.ProcessEnv = {}, expected = 0) =>
    command(root, { ...env, ...overrides }, ["python", ...args], expected);
  const base = "backend/var/council";
  const plannerEvent = `${base}/outgoing/planner/events/planner.jsonl`;
  const judges = JSON.stringify(mode.startsWith("mixed") ? [GUARDRAILS_JUDGE_ID, CONTENT] : [GUARDRAILS_JUDGE_ID]);
  const draft = python([
    "-m", "idhazh.council.night_plan", "--run-id", RUN, "--commit", sha, "--mode", "manual", "--dispatched", DAY,
    "--judges", judges,
  ]);
  const selection = output(draft.stdout, "selection");
  const prepareEnv = { ...env, COUNCIL_SELECTION: selection, COUNCIL_EVENT_FILE: plannerEvent };
  const prepared = python(["-m", "idhazh", "council-prepare", "--run-id", RUN, "--commit", sha], { COUNCIL_SELECTION: selection });
  const referenceMatrix = python(["-m", "utilities.council_matrix"], { COUNCIL_SELECTION: selection }).stdout;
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
  const previousRoot = join(root, base, slots.invocation);
  const previous = CouncilPreparationReceiptSchema.parse(await Bun.file(join(previousRoot, slots.receipt)).json());
  const guardedRows = async (parent: string, old: boolean) => {
    if (previous.state === "no_work") return [];
    const text = await readFile(join(parent, slots.selection), "utf8");
    return (old ? text.trim().split(/\r?\n[ \t]*\r?\n/) : text.slice(0, -1).split("\n"))
      .map(line => CanaryRunRowSchema.parse(JSON.parse(line)));
  };
  const oldRows = await guardedRows(previousRoot, true);
  await clearInvocation();
  await rm(join(root, base, "outgoing", "planner"), { recursive: true });
  const planned = localCouncil(root, {
    ...prepareEnv, EVENT_NAME: "workflow_dispatch", DISPATCH_DATE: DAY, DISPATCH_JUDGES: judges,
  }, "night-plan");
  let migrated: ReturnType<typeof localCouncil>;
  if (input.measurePreparation) {
    await configureMachineOracle(root);
    const machineEnv = {
      ...prepareEnv, GITHUB_JOB: "draw", IDHAZH_MACHINE_APIS_READY: "true", COUNCIL_RETAIN_REPORT_EVIDENCE: "true",
    };
    const opening = await captureCouncilRunner({ root, env: machineEnv });
    if (opening === undefined) throw new Error("Preparation runner did not retain its original opening");
    migrated = command(root, machineEnv, [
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
    migrated = localCouncil(root, prepareEnv, "prepare");
  }
  const matrixOutput = localCouncil(root, prepareEnv, "matrix").stdout;
  if (!pythonOutput(draft.stdout).equals(planned.stdout) || !pythonOutput(prepared.stdout).equals(migrated.stdout)
    || !pythonOutput(referenceMatrix).equals(matrixOutput)) {
    throw new Error("Council selection, completion marker or matrix differs from the unchanged Python CLI");
  }
  const after = CouncilPreparationReceiptSchema.parse(await Bun.file(join(previousRoot, slots.receipt)).json());
  if (after.state !== previous.state || after.shards !== previous.shards
    || JSON.stringify(after.files.map(file => file.path)) !== JSON.stringify(previous.files.map(file => file.path))
    || JSON.stringify(await guardedRows(previousRoot, false)) !== JSON.stringify(oldRows)) {
    throw new Error("Migrated Guardrails preparation changed the selected records or roots");
  }
  for (const { path, size_bytes, sha256 } of after.files) {
    const actual = measureBytes(await readFile(join(previousRoot, path)));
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
    const migrated = localCouncil(root, workerEnv(cell), "verify-work");
    const unchanged = python([
      "-m", "idhazh", "council-shard", "--verify-only", "--tenant", cell.judge_id,
      "--date", cell.date, "--run-id", RUN, "--commit", sha,
      "--shard", String(cell.shard), "--shards", String(cell.shards),
    ], { ...workerEnv(cell), COUNCIL_EVENT_FILE: undefined });
    if (!migrated.stdout.equals(pythonOutput(unchanged.stdout))) throw new Error("Council shard model output differs from the native verifier");
    return migrated;
  }
  async function stageWorker(cell = cellFor(), overrides: NodeJS.ProcessEnv = {}) {
    const { bundle } = councilShardSlots(cell, trial);
    const name = `council-metrics-${cell.judge_id}-${cell.date}-${cell.shard}`;
    if (input.reporting) await sealCouncilReport(root, { ...workerEnv(cell), ...overrides });
    await cp(join(root, bundle), join(incoming, name), { recursive: true });
  }
  function reportEnv(expected = 0, unitsResult = "success") {
    return {
      ...env, GITHUB_JOB: "save_council_results", COUNCIL_SELECTION: selection, COUNCIL_MATRIX: matrix,
      COUNCIL_PLANNED_DATE: DAY, COUNCIL_PLANNING_RESULT: "success", COUNCIL_UNITS_RESULT: unitsResult,
      COUNCIL_COLLECTOR_EXIT: String(expected), COUNCIL_COLLECTOR_OUTCOME: expected === 0 ? "success" : "failure",
      COUNCIL_COLLECTOR_FILE_OWNED: "true",
    };
  }
  async function settle(expected = 0, unitsResult = "success", options: { legacySummary?: string; machine?: boolean } = {}) {
    await clearInvocation();
    const args = [
      "-m", "utilities.council_publish", "--config-root", "config", "--repo-root", root,
      "--run-id", RUN, "--commit", sha, "--matrix", matrix, "--units-result", unitsResult,
    ];
    const files = {
      COUNCIL_SELECTION: selection,
      ...(input.reporting ? { COUNCIL_EVENT_FILE: collectorEventFile } : {}),
      ...(options.legacySummary === undefined ? {} : { GITHUB_STEP_SUMMARY: options.legacySummary }),
    };
    const settlement = options.machine ? undefined : python(args, files, expected);
    if (options.machine) {
      const code = await runCouncilMachineTask({
        root, command: ["python", ...args],
        env: { ...reportEnv(expected, unitsResult), ...files, IDHAZH_MACHINE_APIS_READY: "true", COUNCIL_RETAIN_REPORT_EVIDENCE: "true" },
      });
      if (code !== expected) throw new Error(`Python collector exited ${code}, expected ${expected}`);
    }
    const remote = git(root, "--git-dir", origin, "rev-parse", "refs/heads/main");
    const paths = git(root, "--git-dir", origin, "diff", "--name-only", sha, remote).split(/\r?\n/).filter(Boolean);
    return { remote, paths, settlement };
  }
  async function collect(cell = cellFor(), expected = 0, unitsResult = "success", options?: { legacySummary?: string; machine?: boolean }) {
    await stageWorker(cell);
    return settle(expected, unitsResult, options);
  }
  async function resetWorker(cell = cellFor()) {
    await clearInvocation();
    await rm(join(root, councilShardSlots(cell, trial).bundle), { recursive: true, force: true });
    await rm(join(incoming, `council-metrics-${cell.judge_id}-${cell.date}-${cell.shard}`), { recursive: true, force: true });
  }
  return { root, origin, sha, rows, verify, collect, stageWorker, settle, reportEnv, workerEnv, cellFor, config, matrix, resetWorker, trial };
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
