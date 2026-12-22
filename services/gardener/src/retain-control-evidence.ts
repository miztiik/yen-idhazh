/** How does a machine file the listener wrote become a verified file in the bundle, with the receipt the verifier looks for? */
import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { PUBLICATION_RECEIPT_VERSION, PublicationReceiptSchema } from "@idhazh/common-contracts";
import { retainVerifiedLedgerFile, writeAtomically } from "@idhazh/ledger-file-writer";
import type { PersistedLedgerFile } from "@idhazh/ledger-file-writer";
import type { ExpectedControlFile } from "./name-control-evidence";
import { verifyControlFile } from "./read-control-evidence";
import type { ControlRegistry } from "./read-control-evidence";

/**
 * Keep each completed file of the machine listener in the bundle, as the bytes it wrote, and give each its receipt.
 * A file is copied, read back through the same check the verifier of the bundle applies, and only then named by a
 * receipt, so a bundle never names a file that failed it. The bundle folder is made by its first file, so it exists
 * exactly when it holds evidence. A file that fails stops the rest; files kept before it stay, each one verified.
 */
export async function retainControlEvidence(input: {
  /** The listener's private state root and the bundle to keep the files in, both absolute. */
  stateRoot: string;
  bundleRoot: string;
  registry: ControlRegistry;
  opening: ExpectedControlFile;
  task: ExpectedControlFile;
  files: readonly PersistedLedgerFile[];
  hostUnitId: string | null;
}): Promise<void> {
  const { stateRoot, bundleRoot, registry } = input;
  for (const receipt of input.files) {
    // Which expected file a completed file is, by its ledger; everything else about it is checked against that file.
    const file = [input.opening, input.task].find(candidate => receipt.path.startsWith(`raw/${candidate.ledger}/`));
    if (file === undefined) throw new Error("A machine file belongs to no control ledger");
    const path = `state/${receipt.path}`;
    const retained = await retainVerifiedLedgerFile({
      stateRoot, outputRoot: join(bundleRoot, "state"), receipt,
      verify: async () => {
        // A task reading must link to the opening this run kept, or to none; an opening has no link to check.
        const link = file.ledger === "task-performance" ? { hostUnit: input.hostUnitId } : {};
        const { envelope } = await verifyControlFile({ root: bundleRoot, path, file, registry, ...link });
        // The listener's receipt must describe the file it verified, field for field.
        if (receipt.file_id !== envelope.file_id || receipt.unit_id !== envelope.unit_id
          || receipt.content_sha256 !== envelope.content_sha256 || receipt.row_count !== 1 || receipt.covers !== file.date) {
          throw new Error("A machine receipt does not describe the file it names");
        }
      },
    });
    await mkdir(dirname(join(bundleRoot, file.receipt)), { recursive: true });
    await writeAtomically(join(bundleRoot, file.receipt), Buffer.from(JSON.stringify(PublicationReceiptSchema.parse({
      version: PUBLICATION_RECEIPT_VERSION, identity: file.writer, writes: { [path]: retained.file_sha256 },
    }))));
  }
}
