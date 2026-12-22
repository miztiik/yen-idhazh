/** Which envelope does one named ledger file carry, and does it sit where that envelope says, judged from its footer alone? */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { RelPathSchema } from "@idhazh/common-contracts";
import type { FileEnvelope } from "@idhazh/common-contracts";
import { findEnvelopeMismatch } from "./find-envelope-mismatch";
import type { EnvelopeMismatch } from "./find-envelope-mismatch";
import type { LedgerRegistration } from "./ledger-types";
import { readLedgerParquetEnvelope } from "./parquet/read-ledger-envelope";
import { initializeParquetWasm } from "./parquet/wasm-serializer";
import { parseLedgerFilePath } from "./parse-ledger-file-path";
import type { LedgerFileLocation } from "./parse-ledger-file-path";
import { isMissingLedgerPath, regularLedgerPath } from "./regular-ledger-path";
import { validateRegistration } from "./registration";
import { StoredLedgerFileRefused } from "./stored-ledger-file-refused";
import type { StoredLedgerFileRefusal } from "./stored-ledger-file-refused";

export type InspectStoredLedgerFileInput = Readonly<{
  /** The state root every ledger path is relative to. */
  root: string;
  /** The file's POSIX path relative to `root`. */
  path: string;
  registration: LedgerRegistration;
  /** The newest row schema stamp the caller can read. */
  maxSchemaVersion: string;
}>;

export type InspectedLedgerFile = Readonly<{
  location: LedgerFileLocation;
  bytes: Uint8Array;
  fileSha256: string;
  envelope: FileEnvelope;
}>;

const PARQUET_MAGIC = [0x50, 0x41, 0x52, 0x31];

class ContainerFailure extends Error {}
const containerFailure = (message: string, cause?: unknown) =>
  cause === undefined ? new Error(message) : new ContainerFailure(message, { cause });

const MISMATCH_REFUSALS = {
  ledger: "envelope-mismatch", "unit-id": "envelope-mismatch", "file-id": "envelope-mismatch",
  "schema-version": "schema-too-new", covers: "location-mismatch", period: "location-mismatch",
  tier: "location-mismatch", "file-name": "location-mismatch",
} as const satisfies Record<EnvelopeMismatch, StoredLedgerFileRefusal>;

/**
 * The first half of reading a ledger file: a regular file at a registered location whose footer envelope agrees with
 * that location. No row is decoded. A refusal is a `StoredLedgerFileRefused` naming the path only when it is safe.
 */
export async function inspectStoredLedgerFile(input: InspectStoredLedgerFileInput): Promise<InspectedLedgerFile> {
  const { root, path, registration, maxSchemaVersion } = input;
  validateRegistration(registration.name, registration);
  const safePath = RelPathSchema.safeParse(path).success ? path : "(invalid path)";
  const refuse = (reason: StoredLedgerFileRefusal) => new StoredLedgerFileRefused(reason, safePath, []);
  const location = safePath === path ? parseLedgerFilePath(path, registration.prefix) : undefined;
  if (location === undefined) throw refuse("path-refused");
  let absolute: string;
  try {
    absolute = await regularLedgerPath(root, path, "file", () => refuse("path-refused"));
  } catch (error) {
    throw isMissingLedgerPath(error) ? refuse("file-missing") : error;
  }

  const bytes = await readFile(absolute);
  const fileSha256 = createHash("sha256").update(bytes).digest("hex");
  if (!PARQUET_MAGIC.every((byte, index) => bytes[index] === byte)) throw refuse("unsupported-container");
  if (location.suffix !== "parquet") throw refuse("location-mismatch");
  await initializeParquetWasm();
  let envelope: FileEnvelope;
  try {
    envelope = readLedgerParquetEnvelope(bytes, containerFailure);
  } catch (error) {
    throw refuse(error instanceof ContainerFailure ? "container-malformed" : "envelope-mismatch");
  }
  const mismatch = findEnvelopeMismatch(envelope, {
    ledger: registration.name, covers: location.covers, period: location.period, fileId: location.fileId,
    maxSchemaVersion,
  });
  if (mismatch !== undefined) throw refuse(MISMATCH_REFUSALS[mismatch]);
  return { location, bytes, fileSha256, envelope };
}
