/** How does a completed machine file become a verified copy under a root's state folder? */
import { join } from "node:path";
import { retainVerifiedLedgerFile } from "@idhazh/ledger-file-writer";
import type { PersistedLedgerFile } from "@idhazh/ledger-file-writer";
import type { ExpectedControlFile } from "./name-control-evidence";
import { verifyControlFile } from "./read-control-evidence";
import type { ControlRegistry } from "./read-control-evidence";

/** Where a retained file is, relative to the root it was copied under, and the digest of its bytes. */
export type RetainedMachineFile = Readonly<{ path: string; sha256: string }>;

/**
 * Copy one completed file of the machine listener to `state/<receipt path>` under `root`, byte for byte, and read it
 * back there through the check a verifier applies: written for exactly this writer, in its ledger's raw day, described
 * field for field by the listener's receipt and, for a task reading, linked to `hostUnitId`. A copy that fails the
 * check is removed again, when this call made it.
 */
export async function retainVerifiedMachineFile(input: {
  stateRoot: string; root: string; registry: ControlRegistry; file: ExpectedControlFile; receipt: PersistedLedgerFile;
  hostUnitId: string | null;
}): Promise<RetainedMachineFile> {
  const { stateRoot, root, registry, file, receipt } = input;
  const path = `state/${receipt.path}`;
  const retained = await retainVerifiedLedgerFile({
    stateRoot, outputRoot: join(root, "state"), receipt,
    verify: async () => {
      // A task reading must link to the opening this run kept, or to none; an opening has no link to check.
      const link = file.ledger === "task-performance" ? { hostUnit: input.hostUnitId } : {};
      const { envelope } = await verifyControlFile({ root, path, file, registry, ...link });
      // The listener's receipt must describe the file it verified, field for field.
      if (receipt.file_id !== envelope.file_id || receipt.unit_id !== envelope.unit_id
        || receipt.content_sha256 !== envelope.content_sha256 || receipt.row_count !== 1 || receipt.covers !== file.date) {
        throw new Error("A machine receipt does not describe the file it names");
      }
    },
  });
  return { path, sha256: retained.file_sha256 };
}
