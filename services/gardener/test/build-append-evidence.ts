/** Which real native evidence of whole runners, and which download folders of it, do the append tests build? */
import { cp, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PersistedLedgerFileSchema } from "@idhazh/ledger-file-writer";
import type { PersistedLedgerFile } from "@idhazh/ledger-file-writer";
import { z } from "zod";
import { nameControlArtifact, nameControlOpening, nameControlTask } from "../src/name-control-evidence";
import type { ControlJob, ControlOperation, ExpectedControlFile } from "../src/name-control-evidence";
import { addToBundle } from "./build-control-evidence";
import { makeCheckoutRoot, REVISION } from "./build-gardener-service";

const HOST_PROBES = fileURLToPath(new URL("../../host-probes", import.meta.url));
const OneFile = z.object({ files: z.tuple([PersistedLedgerFileSchema]) });
const NativeReplySchema = z.object({ opening: OneFile, recorded: z.array(OneFile) });

// The control run these tests name its evidence by: a day that is not the day the tests run, because the evidence is dated by the
// control run id and never by the clock, and the run's id after it.
export const CONTROL_RUN_ID = "2026-11-30-17";
export const EVIDENCE_DAY = "2026-11-30";

/** One runner's evidence to write: the job, the run and attempt it ran in, the commit, and each operation it timed with how it ended. */
export type NativeJobRun = {
  job: ControlJob;
  attempt: number;
  tasks: readonly { operation: ControlOperation; outcome: "success" | "error" }[];
  run_id?: string;
  revision?: string;
};

export type NativeJobEvidence = {
  readonly job: ControlJob;
  readonly attempt: number;
  readonly opening: ExpectedControlFile;
  readonly openingEvidence: { stateRoot: string; file: PersistedLedgerFile };
  readonly tasks: readonly { expected: ExpectedControlFile; evidence: { stateRoot: string; file: PersistedLedgerFile } }[];
};

/**
 * One opening fingerprint and one linked task reading for each operation of each runner, written by the real native
 * handlers that `services/host-probes/test/write-gardener-control.ts` runs, each runner in a state root of its own.
 */
export async function writeNativeJobs(runs: readonly NativeJobRun[]): Promise<NativeJobEvidence[]> {
  const parent = await makeCheckoutRoot();
  const planned = runs.map((run, index) => {
    const opening = nameControlOpening(run.job, { run_id: run.run_id ?? CONTROL_RUN_ID, attempt: run.attempt, revision: run.revision ?? REVISION });
    return { run, opening, tasks: run.tasks.map(task => ({ ...task, expected: nameControlTask(opening, task.operation) })), stateRoot: join(parent, `native-${index}`, "state") };
  });
  const request = planned.map(({ opening, tasks, stateRoot }) => ({
    state: stateRoot,
    request: { date: opening.date, writer: opening.writer },
    tasks: tasks.map(({ expected, outcome }) => {
      const { job: _job, producer: _producer, ...writer } = expected.writer;
      return { date: expected.date, writer, measurement: { task_kind: "workflow-task", outcome, elapsed_ms: 1.25 } };
    }),
  }));
  const child = Bun.spawn([process.execPath, "run", "--no-install", "test/write-gardener-control.ts"], {
    cwd: HOST_PROBES, stdin: new Blob([JSON.stringify(request)]), stdout: "pipe", stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  if (exitCode !== 0) throw new Error(`The native evidence writer failed: ${stderr}`);
  const replies = stdout.split("\n").filter(line => line !== "").map(line => NativeReplySchema.parse(JSON.parse(line)));
  return planned.map(({ run, opening, tasks, stateRoot }, index) => {
    const reply = replies[index];
    if (reply === undefined || reply.recorded.length !== tasks.length) throw new Error("The native evidence writer answered fewer runs than it was given");
    return {
      job: run.job, attempt: run.attempt, opening, openingEvidence: { stateRoot, file: reply.opening.files[0] },
      tasks: tasks.map((task, position) => ({ expected: task.expected, evidence: { stateRoot, file: reply.recorded[position]!.files[0] } })),
    };
  });
}

/** Keep one runner's files in a bundle, as the runner's producer does: each native file copied in, with the receipt that names it. */
export async function fillBundle(bundleRoot: string, evidence: NativeJobEvidence, only: { opening?: boolean; tasks?: readonly number[] } = {}): Promise<void> {
  if (only.opening !== false) await addToBundle(bundleRoot, evidence.openingEvidence, evidence.opening);
  for (const [position, task] of evidence.tasks.entries()) {
    if (only.tasks === undefined || only.tasks.includes(position)) await addToBundle(bundleRoot, task.evidence, task.expected);
  }
}

export type IncomingArtifact = { evidence: NativeJobEvidence; fill?: Parameters<typeof fillBundle>[2] };

/**
 * A download folder as the workflow leaves it, at `incoming` when one is named and in a fresh folder otherwise. Each artifact
 * is in a folder of its own name, or, `flat`, at the top of the download, which is where a download of one artifact may
 * leave its files.
 */
export async function buildIncoming(artifacts: readonly IncomingArtifact[], layout: "folders" | "flat" = "folders", incoming?: string): Promise<string> {
  const download = incoming ?? join(await makeCheckoutRoot(), "incoming");
  await mkdir(download, { recursive: true });
  for (const { evidence, fill } of artifacts) {
    const bundle = layout === "flat" ? download : join(download, nameControlArtifact(evidence.job, evidence.opening.writer.run_id, evidence.attempt));
    await fillBundle(bundle, evidence, fill);
  }
  return download;
}

/** A copy of a download folder, so a case can change its files without changing another's. */
export async function copyIncoming(incoming: string): Promise<string> {
  const copy = join(await makeCheckoutRoot(), "incoming");
  await cp(incoming, copy, { recursive: true });
  return copy;
}
