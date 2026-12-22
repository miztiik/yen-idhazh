/** Which receipts of which artifacts may one append of control evidence admit, and which check refuses the rest? */
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { isAttemptOfRun } from "./check-attempt-of-run";
import { ControlAdmissionRefusal } from "./declare-control-admission-refusal";
import { APPEND_JOB, CONTROL_OPERATIONS_OF, nameControlArtifact, nameControlOpening, nameControlTask, UPLOADING_JOBS } from "./name-control-evidence";
import type { ControlJob, ControlOperation, ControlRun, ExpectedControlFile, UploadingJob } from "./name-control-evidence";
import { ControlEvidenceRefusal, readControlReceipt } from "./read-control-evidence";
import type { ControlRegistry, VerifiedControlFile } from "./read-control-evidence";

// This ports `_readings` of the Python appender and the set checks around it. Which files a job is checked for comes from
// its name and run alone, the check of one file is `readControlReceipt`'s, and nothing here reads a word a receipt wrote.

/** A file that passed every check, with the job it came from, the path it lands at and the very bytes its receipt hashed. */
export type AdmittedControlFile = { readonly job: ControlJob; readonly path: string; readonly sha256: string; readonly bytes: Uint8Array };

const admitted = (job: ControlJob, file: VerifiedControlFile): AdmittedControlFile =>
  ({ job, path: file.path, sha256: file.sha256, bytes: file.bytes });

// The check words of one file are the refusal's own, said for the runner it came from. Anything else is a defect.
function refuse(error: unknown, job: ControlJob): never {
  if (error instanceof ControlAdmissionRefusal) throw error;
  if (error instanceof ControlEvidenceRefusal) throw new ControlAdmissionRefusal(error.id, job, error);
  throw error;
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR")) return false;
    throw error;
  }
}

// A link or a folder at a name counts as being there: it is the receipt reader that refuses it, by its own check.
async function chooseBundleRoot(input: {
  incoming: string; job: UploadingJob; artifact: string; files: readonly ExpectedControlFile[]; alone: boolean;
}): Promise<string> {
  const folder = join(input.incoming, input.artifact);
  const flat = await Promise.all(input.files.map(file => exists(join(input.incoming, ...file.receipt.split("/")))));
  if (!flat.includes(true)) return folder;
  // A download of one artifact may leave its files at the top, and then no folder of the artifact may stand beside them.
  if (!input.alone || await exists(folder)) throw new ControlAdmissionRefusal("layout-mixed", input.job);
  return input.incoming;
}

async function admitJob(input: {
  incoming: string; job: UploadingJob; attempt: number; run: ControlRun; registry: ControlRegistry; alone: boolean;
}): Promise<AdmittedControlFile[]> {
  const { incoming, job, attempt, run, registry } = input;
  const opening = nameControlOpening(job, { run_id: run.run_id, attempt, revision: run.revision });
  const operations: readonly ControlOperation[] = CONTROL_OPERATIONS_OF[job];
  const tasks = operations.map(operation => nameControlTask(opening, operation));
  const root = await chooseBundleRoot({
    incoming, job, artifact: nameControlArtifact(job, run.run_id, attempt), files: [opening, ...tasks], alone: input.alone,
  });
  const found: AdmittedControlFile[] = [];
  try {
    // A task reading links to the opening of its own runner, or to none when the runner took no opening.
    const kept = await readControlReceipt({ root, file: opening, registry });
    if (kept !== undefined) found.push(admitted(job, kept));
    for (const task of tasks) {
      const reading = await readControlReceipt({ root, file: task, registry, hostUnit: kept?.envelope.unit_id ?? null });
      if (reading !== undefined) found.push(admitted(job, reading));
    }
  } catch (error) {
    return refuse(error, job);
  }
  if (found.length === 0) throw new ControlAdmissionRefusal("evidence-absent", job);
  return found;
}

function holdOnce(held: readonly AdmittedControlFile[], file: AdmittedControlFile): void {
  if (held.some(other => other.path === file.path)) throw new ControlAdmissionRefusal("duplicate-path", file.job);
}

/**
 * The files the named jobs uploaded, in job order, each the whole native file its receipt hashed. The checkout must be at
 * the revision the run's identities carry (`head` is where it is), and a job is named by the attempt it ran in, which a run
 * cannot have passed. A job named with no attempt supplied none, and is not an error. A named job must have uploaded at
 * least one of its files, and a missing opening is fine only when none of its tasks links to one. Artifacts are found in a
 * folder of their own name, or, when exactly one is named, at the top of the download.
 */
export async function admitNamedControlEvidence(input: {
  incoming: string; head: string; run: ControlRun; attempts: Readonly<Record<UploadingJob, number | null>>; registry: ControlRegistry;
}): Promise<AdmittedControlFile[]> {
  const { incoming, head, run, attempts, registry } = input;
  if (head !== run.revision) throw new ControlAdmissionRefusal("not-on-revision", null);
  const named: { job: UploadingJob; attempt: number }[] = [];
  for (const job of UPLOADING_JOBS) {
    const attempt = attempts[job];
    if (attempt === null) continue;
    if (!isAttemptOfRun(attempt, run.attempt)) throw new ControlAdmissionRefusal("attempt-outside-run", job);
    named.push({ job, attempt });
  }
  const files: AdmittedControlFile[] = [];
  for (const { job, attempt } of named) {
    for (const file of await admitJob({ incoming, job, attempt, run, registry, alone: named.length === 1 })) {
      holdOnce(files, file);
      files.push(file);
    }
  }
  return files;
}

/**
 * The files of this job's own evidence, from the bundle it kept, that may land beside the named evidence, as the Python appender
 * admits them: the opening when the bundle holds one, whether or not its reading is there, and the reading when it holds that
 * too. A reading links to the opening beside it, or to none when there is no opening, and it must be a completed one. No file
 * may meet a path the set already holds.
 */
export async function admitOwnControlEvidence(input: {
  bundle: string; run: ControlRun; registry: ControlRegistry; held: readonly AdmittedControlFile[];
}): Promise<AdmittedControlFile[]> {
  const job = APPEND_JOB;
  const opening = nameControlOpening(job, input.run);
  const task = nameControlTask(opening, "prepare-control-append");
  let kept: VerifiedControlFile | undefined;
  let reading: VerifiedControlFile | undefined;
  try {
    kept = await readControlReceipt({ root: input.bundle, file: opening, registry: input.registry });
    reading = await readControlReceipt({ root: input.bundle, file: task, registry: input.registry, hostUnit: kept?.envelope.unit_id ?? null });
  } catch (error) {
    return refuse(error, job);
  }
  // Only a reading that is there is held to the outcome: with none, the opening lands alone.
  if (reading !== undefined && (!("outcome" in reading.row) || reading.row.outcome !== "success")) {
    throw new ControlAdmissionRefusal("preparation-not-completed", job);
  }
  const own = [kept, reading].flatMap(file => file === undefined ? [] : [admitted(job, file)]);
  const held = [...input.held];
  for (const file of own) {
    holdOnce(held, file);
    held.push(file);
  }
  return own;
}
