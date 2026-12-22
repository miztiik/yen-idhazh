/** Which exact file does one control-evidence receipt admit, and which check refuses it? */
import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  CurrentTaskPerformanceRowContract, HOST_HARDWARE_VERSION, HostHardwareRowSchema, PublicationReceiptSchema,
} from "@idhazh/common-contracts";
import type { FileEnvelope, HostHardwareRow } from "@idhazh/common-contracts";
import { loadHostFingerprintRegistration } from "@idhazh/host-probes/machine-telemetry";
import { regularLedgerPath, verifyPrivateRawFile } from "@idhazh/ledger-file-writer";
import type { LedgerRegistration, LedgerRowContract, PersistedLedgerFile } from "@idhazh/ledger-file-writer";
import { loadTaskPerformanceRegistration } from "@idhazh/task-performance/api";
import type { z } from "zod";
import type { CheckRefusedId } from "./declare-control-checks";
import { nameRawScope } from "./name-control-evidence";
import type { ExpectedControlFile } from "./name-control-evidence";

// This ports `idhazh.telemetry.machine_evidence.read_receipt`, `verify_file`, `verified_raw` and `verified_reading`
// for ONE receipt. It proves a file is consistent with the name it was filed under, and that it is the exact file a
// receipt hashed. It does not prove who wrote it, as the Python verifier does not.

/** The checks one receipt can fail: the members of the refusal's closed list of check words that a single file can break. A refusal is one of these words and no text of what it read. */
export const CONTROL_CHECK_IDS = ["receipt-invalid", "outside-admitted-day", "bytes-changed", "file-invalid", "host-link"] as const satisfies readonly CheckRefusedId[];
export type ControlCheckId = (typeof CONTROL_CHECK_IDS)[number];

/** A control file one check refused. The message is fixed wording around the id, so no text the file held reaches a log. */
export class ControlEvidenceRefusal extends Error {
  constructor(readonly id: ControlCheckId, cause?: unknown) {
    super(`Control evidence refused (${id})`, { cause });
    this.name = "ControlEvidenceRefusal";
  }
}

// The writer name the native ledger writer records in a file's footer: a closed member of the envelope's vocabulary.
const NATIVE_LEDGER_WRITER = "idhazh_typescript.ledger.parquet";
const STATE_FOLDER = "state";
const HOST_CONTRACT: LedgerRowContract<HostHardwareRow> = { schema: HostHardwareRowSchema, schemaVersion: HOST_HARDWARE_VERSION };
// Only the current layout reads: the producer and the reader are jobs of one run at one commit.
const TASK_CONTRACT = CurrentTaskPerformanceRowContract;
type TaskRow = z.output<typeof TASK_CONTRACT.schema>;

export type ControlRegistry = { readonly host: LedgerRegistration; readonly task: LedgerRegistration };

/** The two ledgers a control file belongs to, as the committed registry declares them. */
export async function loadControlRegistry(configRoot: string): Promise<ControlRegistry> {
  const [host, task] = await Promise.all([
    loadHostFingerprintRegistration(configRoot), loadTaskPerformanceRegistration(join(configRoot, "ledgers.json")),
  ]);
  return { host, task };
}

export type VerifiedControlFile = {
  readonly file: ExpectedControlFile;
  /** `state/raw/<ledger>/<YYYY>/<MM>/<DD>/<file_id>.parquet`, relative to the bundle: the path the identity makes. */
  readonly path: string;
  readonly sha256: string;
  readonly bytes: Uint8Array;
  readonly envelope: FileEnvelope;
  readonly row: HostHardwareRow | TaskRow;
};

// A named file under `root` that is a regular file reached through no link and, where that exists, not executable.
async function readRegularFile(root: string, path: string, refused: ControlCheckId): Promise<Buffer> {
  try {
    const resolved = await regularLedgerPath(root, path, "file", () => new ControlEvidenceRefusal(refused));
    if (process.platform !== "win32" && ((await lstat(resolved)).mode & 0o111) !== 0) throw new ControlEvidenceRefusal(refused);
    return await readFile(resolved);
  } catch (error) {
    throw error instanceof ControlEvidenceRefusal ? error : new ControlEvidenceRefusal(refused, error);
  }
}

// What a file's footer and its one row must say about the writer, whichever ledger the file is in.
function readHeldRow<Row extends object>(
  checked: { envelope: FileEnvelope; rows: readonly { row: Row }[]; receipt: PersistedLedgerFile },
  file: ExpectedControlFile, statePath: string,
): Row {
  const [held] = checked.rows;
  if (checked.receipt.path !== statePath || checked.rows.length !== 1 || held === undefined
    || !isDeepStrictEqual(checked.envelope.identity, file.writer) || checked.envelope.writer !== NATIVE_LEDGER_WRITER) {
    throw new ControlEvidenceRefusal("file-invalid");
  }
  return held.row;
}

/**
 * The exact file at `path` under `root`, a bundle, which `file` admits: inside its ledger's raw day, the very bytes
 * `sha256` names when it is given, a whole native file written for exactly this writer, and, for a task reading,
 * linked to the opening unit `hostUnit` (null when there is no opening). The path and file id are the ones the
 * identity makes: a path a receipt names is only compared with them, never followed.
 */
export async function verifyControlFile(input: {
  root: string; path: string; sha256?: string; file: ExpectedControlFile; registry: ControlRegistry; hostUnit?: string | null;
}): Promise<VerifiedControlFile> {
  const { root, path, file, registry, hostUnit } = input;
  const { writer } = file;
  if (file.ledger === "task-performance" && hostUnit === undefined) {
    throw new TypeError("A task reading is checked against its opening's unit, or null");
  }
  if (!path.startsWith(`${nameRawScope(file.ledger, file.date)}/`)) throw new ControlEvidenceRefusal("outside-admitted-day");
  const bytes = await readRegularFile(root, path, "file-invalid");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (input.sha256 !== undefined && sha256 !== input.sha256) throw new ControlEvidenceRefusal("bytes-changed");
  const statePath = path.slice(STATE_FOLDER.length + 1);
  const fileId = statePath.endsWith(".parquet") ? statePath.slice(statePath.lastIndexOf("/") + 1, -".parquet".length) : "";
  try {
    if (file.ledger === "host-fingerprint") {
      const checked = await verifyPrivateRawFile(bytes, fileId, registry.host, file.date, HOST_CONTRACT);
      const row = readHeldRow(checked, file, statePath);
      if (row.date !== file.date || row.run_id !== writer.run_id || row.pipeline_name !== writer.pipeline_name
        || row.task_name !== writer.task_name || row.shard !== writer.shard || row.job !== writer.job) {
        throw new ControlEvidenceRefusal("file-invalid");
      }
      return { file, path, sha256, bytes, envelope: checked.envelope, row };
    }
    const checked = await verifyPrivateRawFile(bytes, fileId, registry.task, file.date, TASK_CONTRACT);
    const row = readHeldRow(checked, file, statePath);
    if (row.date !== file.date || row.run_id !== writer.run_id || row.pipeline_name !== writer.pipeline_name
      || row.task_name !== writer.task_name || row.shard !== writer.shard || row.task_kind !== "workflow-task") {
      throw new ControlEvidenceRefusal("file-invalid");
    }
    if (row.host_unit_id !== hostUnit) throw new ControlEvidenceRefusal("host-link");
    return { file, path, sha256, bytes, envelope: checked.envelope, row };
  } catch (error) {
    throw error instanceof ControlEvidenceRefusal ? error : new ControlEvidenceRefusal("file-invalid", error);
  }
}

// Nothing at the receipt's name is not a refusal: a runner whose evidence was never produced has no receipt.
async function readReceiptText(root: string, path: string): Promise<string | undefined> {
  try {
    return (await readRegularFile(root, path, "receipt-invalid")).toString("utf8");
  } catch (error) {
    const missing = error instanceof ControlEvidenceRefusal && error.cause instanceof Error
      && "code" in error.cause && error.cause.code === "ENOENT";
    if (missing) return undefined;
    throw error;
  }
}

/**
 * The one file the receipt a bundle keeps for `file` admits, or undefined when the bundle has no receipt at that
 * name. The receipt must name this writer and exactly one write.
 */
export async function readControlReceipt(input: {
  root: string; file: ExpectedControlFile; registry: ControlRegistry; hostUnit?: string | null;
}): Promise<VerifiedControlFile | undefined> {
  const text = await readReceiptText(input.root, input.file.receipt);
  if (text === undefined) return undefined;
  let writes: [string, string][];
  try {
    const receipt = PublicationReceiptSchema.parse(JSON.parse(text));
    if (!isDeepStrictEqual(receipt.identity, input.file.writer)) throw new ControlEvidenceRefusal("receipt-invalid");
    writes = Object.entries(receipt.writes);
  } catch (error) {
    throw error instanceof ControlEvidenceRefusal ? error : new ControlEvidenceRefusal("receipt-invalid", error);
  }
  const [write] = writes;
  if (writes.length !== 1 || write === undefined) throw new ControlEvidenceRefusal("receipt-invalid");
  return verifyControlFile({ ...input, path: write[0], sha256: write[1] });
}
