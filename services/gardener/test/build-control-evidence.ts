/** Which real native control evidence do the Gardener's tests read, and how is it laid out as a bundle? */
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PUBLICATION_RECEIPT_VERSION } from "@idhazh/common-contracts";
import { PersistedLedgerFileSchema } from "@idhazh/ledger-file-writer";
import type { PersistedLedgerFile } from "@idhazh/ledger-file-writer";
import { createTaskPerformanceHandler, RECORD_TASK_PERFORMANCE_PATH } from "@idhazh/task-performance/api";
import { loadTaskPerformanceSettings } from "@idhazh/task-performance/config";
import { z } from "zod";
import { nameControlOpening, nameControlTask } from "../src/name-control-evidence";
import type { ControlJob, ControlOperation, ExpectedControlFile } from "../src/name-control-evidence";
import { loadControlRegistry, readControlReceipt } from "../src/read-control-evidence";
import { COMMITTED_CONFIG, makeCheckoutRoot, REVISION } from "./build-gardener-service";

const HOST_PROBES = fileURLToPath(new URL("../../host-probes", import.meta.url));
const OneFile = z.object({ files: z.tuple([PersistedLedgerFileSchema]) });
const NativeReplySchema = z.object({ opening: OneFile, recorded: z.tuple([OneFile]) });

export type NativeRun = { job: ControlJob; operation: ControlOperation; run_id: string; attempt: number; outcome: "success" | "error" };
export type NativeEvidence = {
  readonly opening: ExpectedControlFile;
  readonly task: ExpectedControlFile;
  /** The private state root the native writers filled, and the receipts of the two files they wrote in it. */
  readonly stateRoot: string;
  readonly openingFile: PersistedLedgerFile;
  readonly taskFile: PersistedLedgerFile;
};

/**
 * One opening fingerprint and one linked task reading for each run, written by the real native handlers that
 * `services/host-probes/test/write-gardener-control.ts` runs, each run in a state root of its own.
 */
export async function writeNativeEvidence(runs: readonly NativeRun[]): Promise<NativeEvidence[]> {
  const parent = await makeCheckoutRoot();
  const planned = runs.map(({ job, operation, run_id, attempt, outcome }, index) => {
    const opening = nameControlOpening(job, { run_id, attempt, revision: REVISION });
    const task = nameControlTask(opening, operation);
    return { opening, task, outcome, stateRoot: join(parent, `native-${index}`, "state") };
  });
  const request = planned.map(({ opening, task, outcome, stateRoot }) => {
    const { job: _job, producer: _producer, ...taskWriter } = task.writer;
    return {
      state: stateRoot,
      request: { date: opening.date, writer: opening.writer },
      tasks: [{ date: task.date, writer: taskWriter, measurement: { task_kind: "workflow-task", outcome, elapsed_ms: 1.25 } }],
    };
  });
  const child = Bun.spawn([process.execPath, "run", "--no-install", "test/write-gardener-control.ts"], {
    cwd: HOST_PROBES, stdin: new Blob([JSON.stringify(request)]), stdout: "pipe", stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  if (exitCode !== 0) throw new Error(`The native evidence writer failed: ${stderr}`);
  const replies = stdout.split("\n").filter(line => line !== "").map(line => NativeReplySchema.parse(JSON.parse(line)));
  return planned.map(({ opening, task, stateRoot }, index) => {
    const reply = replies[index];
    if (reply === undefined) throw new Error("The native evidence writer answered fewer runs than it was given");
    return { opening, task, stateRoot, openingFile: reply.opening.files[0], taskFile: reply.recorded[0].files[0] };
  });
}

/** What a recorder files for one task, whatever its measurement says: a real reading from the task recorder's own handler. */
export async function writeTaskReading(
  task: ExpectedControlFile, measurement: Record<string, unknown>,
): Promise<{ stateRoot: string; file: PersistedLedgerFile }> {
  const stateRoot = join(await makeCheckoutRoot(), "state");
  const { run_id, attempt, pipeline_name, task_name, shard, git_sha } = task.writer;
  if (pipeline_name === null || task_name === null) throw new Error("A task reading names its pipeline and task");
  const handler = createTaskPerformanceHandler({
    maxRequestBodyBytes: 16384, report: () => {},
    recording: {
      outputRoot: stateRoot, registryPath: join(COMMITTED_CONFIG, "ledgers.json"),
      settings: await loadTaskPerformanceSettings(join(COMMITTED_CONFIG, "idhazh.json")),
      execution: { run_id, attempt, pipeline_name, shard, git_sha, accounting_days: [task.date] },
    },
  });
  try {
    const reply = await handler.fetch(new Request(`http://localhost${RECORD_TASK_PERFORMANCE_PATH}`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ date: task.date, writer: { run_id, attempt, pipeline_name, task_name, shard, git_sha }, measurement }),
    }));
    return { stateRoot, file: OneFile.parse(await reply.json()).files[0] };
  } finally {
    await handler.close();
  }
}

/** A task reading filed with no opening behind it: it links to no host capture. */
export function writeUnlinkedTask(task: ExpectedControlFile) {
  return writeTaskReading(task, { task_kind: "workflow-task", outcome: "success", elapsed_ms: 1.25, host_unit_id: null });
}

/** The receipt a producer keeps for one file: the writer it was filed under and its writes, each with its digest. */
export function buildReceipt(file: ExpectedControlFile, writes: Readonly<Record<string, string>>, version: string = PUBLICATION_RECEIPT_VERSION) {
  return { version, identity: file.writer, writes };
}

export async function writeReceipt(bundleRoot: string, file: ExpectedControlFile, receipt: unknown): Promise<void> {
  await mkdir(dirname(join(bundleRoot, file.receipt)), { recursive: true });
  await writeFile(join(bundleRoot, file.receipt), JSON.stringify(receipt));
}

/** Copy one native file into a bundle and write its receipt, as the Python `save_receipt` does. Returns the file's bundle path. */
export async function addToBundle(
  bundleRoot: string, evidence: { stateRoot: string; file: PersistedLedgerFile }, expected: ExpectedControlFile,
): Promise<string> {
  const path = `state/${evidence.file.path}`;
  await mkdir(dirname(join(bundleRoot, path)), { recursive: true });
  await copyFile(join(evidence.stateRoot, evidence.file.path), join(bundleRoot, path));
  await writeReceipt(bundleRoot, expected, buildReceipt(expected, { [path]: sha256Of(await readFile(join(bundleRoot, path))) }));
  return path;
}

/** The plan job's bundle at `bundlePath` under `root`, read back through the verifier's own check: its opening, and its task linked to that opening. */
export async function readPlanBundle(root: string, bundlePath: string, runId: string, attempt = 1) {
  return readOperationBundle(root, bundlePath, "plan", "plan", runId, attempt);
}

/** The opening of `job` and the reading of `operation` that a bundle under `root` holds, each admitted by the reader. */
export async function readOperationBundle(
  root: string, bundlePath: string, job: ControlJob, operation: ControlOperation, runId: string, attempt = 1,
) {
  const registry = await loadControlRegistry(join(root, "config"));
  const opening = nameControlOpening(job, { run_id: runId, attempt, revision: REVISION });
  const bundle = join(root, bundlePath);
  const kept = await readControlReceipt({ root: bundle, file: opening, registry });
  const task = await readControlReceipt({ root: bundle, file: nameControlTask(opening, operation), registry, hostUnit: kept?.envelope.unit_id ?? null });
  return { opening: kept, task };
}

export function sha256Of(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}
