/** Capture each runner through the TypeScript API and publish the verified batch from the report job. */
import { appendFile, mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createRootContext } from "@idhazh/common-contracts";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { loadSettings as loadFingerprintSettings } from "@idhazh/host-fingerprints/config";
import { captureMachineFingerprint, loadHostFingerprintRegistration } from "@idhazh/host-probes/machine-telemetry";
import { withMachineRecording } from "@idhazh/host-probes/recording-task";
import { regularLedgerPath, writeAtomically } from "@idhazh/ledger-file-writer";
import { IllustratorError } from "./declare-batch";
import { hostDayPath, hostHandoff, hostParquet, hostReceipt, hostScope, readHostRun, readHostScope, verifyHostOutput } from "./host-ledger";
import { loadSettings } from "./load-settings";

async function capture(root: string, env: NodeJS.ProcessEnv) {
  const scope = readHostScope(env);
  const configRoot = join(root, "config");
  const { run_id, attempt, pipeline_name, shard, git_sha, job } = scope.writer;
  if (pipeline_name === null || job === null) throw new IllustratorError("Host fingerprint requires a workflow identity.");
  const registration = await loadHostFingerprintRegistration(configRoot);
  await withMachineRecording({
    root, env, scope: {
      execution: { run_id, attempt, pipeline_name, shard, git_sha, runner_job: job, accounting_days: [scope.date] },
      memoryEnabled: false,
    },
    request: async ({ origin, stateRoot, timeoutMs, signal }) => {
      const result = await captureMachineFingerprint({
        configRoot, origin, date: scope.date, writer: scope.writer, pid: process.pid,
        signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
      });
      if (result === undefined || result.status === "disabled") {
        process.stdout.write(`Host fingerprint disabled for ${scope.task}.\n`);
        return;
      }
      const verified = await verifyHostOutput(result, join(root, stateRoot), scope, registration);
      signal.throwIfAborted();
      const directory = `${hostHandoff}/${scope.task}`;
      const target = join(root, directory);
      await mkdir(target, { recursive: true });
      await writeAtomically(join(target, hostParquet), verified.bytes);
      await writeAtomically(join(target, hostReceipt), Buffer.from(JSON.stringify(verified.response)));
      const outputs = env.GITHUB_OUTPUT;
      if (!outputs) throw new IllustratorError("Host capture output destination is missing.");
      await appendFile(outputs, `artifact=${scope.artifact}\ndirectory=${directory}\n`);
      process.stdout.write(`Recorded host fingerprint for ${scope.task}.\n`);
    },
  });
}

async function openRun(env: NodeJS.ProcessEnv) {
  if (!env.GITHUB_OUTPUT) throw new IllustratorError("Host capture output destination is missing.");
  const { handoff_retention_days, report_retention_days } = (await loadSettings()).workflow;
  await appendFile(env.GITHUB_OUTPUT, [
    `day=${new Date().toISOString().slice(0, 10)}`,
    `handoff_retention_days=${handoff_retention_days}`,
    `report_retention_days=${report_retention_days}`,
    "",
  ].join("\n"));
}

async function publish(root: string, env: NodeJS.ProcessEnv) {
  if (env.GITHUB_REF !== "refs/heads/main" || env.GITHUB_JOB !== "report") {
    throw new IllustratorError("Only the main-branch report job may commit host fingerprints.");
  }
  const run = readHostRun(env);
  const configRoot = join(root, "config");
  const fingerprint = await loadFingerprintSettings(join(configRoot, "idhazh.json"));
  if (!fingerprint.observability.host_fingerprint) {
    process.stdout.write("Host fingerprint ledger capture is disabled.\n");
    return 0;
  }
  const registration = await loadHostFingerprintRegistration(configRoot);
  const settings = await loadSettings();
  const scopes = [
    hostScope(run, "prepare"),
    ...(env.ILLUSTRATOR_PREPARED === "true" ? Object.keys(settings.models).map(id => hostScope(run, "render", id)) : []),
    hostScope(run, "report"),
  ];
  const sourceRoot = join(root, hostHandoff, "verified");
  const files: Awaited<ReturnType<typeof verifyHostOutput>>["file"][] = [];
  const missing: string[] = [];
  for (const scope of scopes) {
    const bundle = scope.task === "report" ? "report" : `incoming/${scope.artifact}`;
    let receipt: string;
    try {
      receipt = await regularLedgerPath(root, `${hostHandoff}/${bundle}/${hostReceipt}`, "file",
        () => new IllustratorError("Invalid host fingerprint receipt file."));
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
      missing.push(scope.task);
      continue;
    }
    const verified = await verifyHostOutput(JSON.parse(await readFile(receipt, "utf8")), dirname(receipt), scope, registration, true);
    const target = join(sourceRoot, verified.file.source_path);
    await mkdir(dirname(target), { recursive: true });
    await writeAtomically(target, verified.bytes);
    files.push(verified.file);
  }
  if (missing.length) writeLogLine(`::warning title=Host fingerprints missing::${missing.join(", ")}`);
  if (!files.length) throw new IllustratorError("No verified host fingerprints to commit.");
  const { deliverDataOverHttp } = await import("@idhazh/data-delivery-api");
  const result = await deliverDataOverHttp({
    root, directory: `${hostHandoff}/delivery`, sourceRoot,
    permittedPaths: [`state/${hostDayPath(run.date, registration)}`],
    files: files.map(({ source_path, target_path }) => ({ source_path, target_path })),
    verifiedBatch: { base_commit: run.revision, files },
    run: { run_id: run.id, attempt: run.attempt, started_at: new Date().toISOString(), context: createRootContext() },
    message: `article-illustrator: host fingerprints for ${run.date} run ${run.id}`,
  });
  if (result.commit === null) throw new IllustratorError("Host fingerprint ledger commit was not confirmed.");
  process.stdout.write(`Host fingerprint ledger: ${result.files}/${scopes.length} files on main (${result.commit}).\n`);
  if (env.GITHUB_STEP_SUMMARY) {
    await appendFile(env.GITHUB_STEP_SUMMARY, `Host fingerprints on main: ${result.files}/${scopes.length}. Commit: \`${result.commit}\`.\n\n`);
  }
  return missing.length === 0 ? 0 : 1;
}

if (import.meta.main) {
  try {
    const [action] = process.argv.slice(2);
    const root = process.cwd();
    if (action === "open-run") await openRun(process.env);
    else if (action === "capture") await capture(root, process.env);
    else if (action === "publish") process.exitCode = await publish(root, process.env);
    else throw new IllustratorError("Choose open-run, capture or publish for the illustrator host ledger.");
  } catch (error) {
    const code = error instanceof Error && "code" in error && typeof error.code === "string" && /^[A-Z0-9_]+$/.test(error.code)
      ? ` (${error.code})` : "";
    writeLogLine(error instanceof IllustratorError ? error.message : `Illustrator host fingerprint operation failed${code}.`);
    process.exitCode = 1;
  }
}
