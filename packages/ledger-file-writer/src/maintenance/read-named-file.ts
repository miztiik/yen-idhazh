/** How is one named ledger file inspected or read, its bytes pinned and every refusal turned into a period refusal? */
import { resolve } from "node:path";
import type { LedgerAdmission } from "../declare-ledger-admission";
import { inspectStoredLedgerFile } from "../inspect-stored-ledger-file";
import type { InspectedLedgerFile } from "../inspect-stored-ledger-file";
import type { LedgerRegistration } from "../ledger-types";
import { MaintenanceRefusal } from "../maintenance-refusal";
import { readStoredLedgerFile } from "../read-stored-ledger-file";
import type { StoredLedgerFile } from "../read-stored-ledger-file";
import { StoredLedgerFileRefused } from "../stored-ledger-file-refused";
import type { StoredLedgerFileRefusal } from "../stored-ledger-file-refused";
import { STATE_DIRECTORY } from "./name-period-sources";
import type { PeriodRefusal } from "./period-maintenance-result";
import type { SourcePins } from "./pin-maintenance-sources";

/** Every word the stored-file reader can say, and what a period maintenance calls it: a new reader word does not compile. */
const PERIOD_REFUSAL_OF = {
  "file-missing": "missing-local-member",
  "path-refused": "malformed-member",
  "unsupported-container": "unsupported-member",
  "schema-too-new": "unsupported-member",
  "container-malformed": "unreadable-member",
  "envelope-mismatch": "unreadable-member",
  "location-mismatch": "unreadable-member",
  "digest-mismatch": "unreadable-member",
  "unsafe-number": "unreadable-member",
  "unknown-column": "unreadable-member",
  "identity-mismatch": "unreadable-member",
  "row-refused": "unreadable-member",
} as const satisfies Record<StoredLedgerFileRefusal, PeriodRefusal>;

export type NamedFileReader<Row extends object> = Readonly<{
  /** The repository root; every named path is relative to it and starts with `state/`. */
  root: string;
  registry: LedgerRegistration;
  admission: LedgerAdmission<Row>;
  pins: SourcePins;
}>;

const stateRelative = (path: string): string => path.slice(STATE_DIRECTORY.length + 1);
const stateRootOf = (root: string): string => resolve(root, STATE_DIRECTORY);

/** The newest row stamp any contract of the admission reads. */
export function newestStampOf(admission: LedgerAdmission<object>): string {
  return admission.contracts.reduce((newest, { schemaVersion }) => schemaVersion > newest ? schemaVersion : newest, "");
}

function translated(error: unknown, path: string): unknown {
  return error instanceof StoredLedgerFileRefused
    ? new MaintenanceRefusal(PERIOD_REFUSAL_OF[error.reason], path) : error;
}

/** The footer of one named file, read without a row, so a caller can order and count files before it reads any. */
export async function inspectNamedFile<Row extends object>(
  reader: NamedFileReader<Row>, path: string,
): Promise<InspectedLedgerFile> {
  try {
    return await inspectStoredLedgerFile({
      root: stateRootOf(reader.root), path: stateRelative(path), registration: reader.registry,
      maxSchemaVersion: newestStampOf(reader.admission),
    });
  } catch (error) {
    throw translated(error, path);
  }
}

/** One named file read through the ledger's admission; its bytes are pinned, and every later read must agree. */
export async function readNamedFile<Row extends object>(
  reader: NamedFileReader<Row>, path: string,
): Promise<StoredLedgerFile<Row>> {
  let file: StoredLedgerFile<Row>;
  try {
    file = await readStoredLedgerFile({
      root: stateRootOf(reader.root), path: stateRelative(path), registration: reader.registry,
      admission: reader.admission,
    });
  } catch (error) {
    throw translated(error, path);
  }
  reader.pins.record({
    path, tier: file.tier, period: file.period, covers: file.covers, bytes: file.bytes, file_sha256: file.fileSha256,
  });
  return file;
}
