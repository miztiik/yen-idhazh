/** Is a staging root a real directory beneath the repository root, so a written file cannot land anywhere else? */
import { lstat, realpath } from "node:fs/promises";
import { resolve } from "node:path";
import { RelPathSchema } from "@idhazh/common-contracts";
import { MaintenanceRefusal } from "../maintenance-refusal";
import { isMissingLedgerPath } from "../regular-ledger-path";
import { STATE_DIRECTORY } from "./name-period-sources";

/**
 * The directory must exist already and must not be a link or reach outside the root through one. Returns the output
 * root the writer fills: the file lands at `<stagingRoot>/state/compact/...`, mirroring where it belongs.
 */
export async function validateStagingRoot(root: string, stagingRoot: string): Promise<string> {
  if (!RelPathSchema.safeParse(stagingRoot).success) throw new MaintenanceRefusal("malformed-member", null);
  const absolute = resolve(root, stagingRoot);
  const info = await lstat(absolute).catch(error => {
    if (isMissingLedgerPath(error)) throw new MaintenanceRefusal("missing-local-member", stagingRoot);
    throw error;
  });
  if (!info.isDirectory() || info.isSymbolicLink()) throw new MaintenanceRefusal("malformed-member", stagingRoot);
  const [rootPath, actual] = await Promise.all([realpath(root), realpath(absolute)]);
  if (actual !== resolve(rootPath, stagingRoot)) throw new MaintenanceRefusal("malformed-member", stagingRoot);
  return resolve(absolute, STATE_DIRECTORY);
}
