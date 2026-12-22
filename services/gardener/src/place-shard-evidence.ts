/** How do the machine files of one shard become verified files in its checkout, ready to land in its commit? */
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { RecordedOpening } from "@idhazh/host-probes/machine-telemetry";
import type { PersistedLedgerFile } from "@idhazh/ledger-file-writer";
import { writeGardenerDiagnostic } from "./declare-gardener-diagnostics";
import type { ControlRun, ExpectedControlFile } from "./name-control-evidence";
import { nameShardOpening, nameShardTask } from "./name-shard-evidence";
import { loadControlRegistry } from "./read-control-evidence";
import type { ControlRegistry } from "./read-control-evidence";
import { retainVerifiedMachineFile } from "./retain-machine-file";

/** The evidence a shard's checkout holds for its commit, and how to take it out again. */
export type PlacedEvidence = Readonly<{
  // The UTC day of the wake, whose raw folders alone may hold these files.
  day: string;
  // Repository-relative and POSIX.
  paths: readonly string[];
  // Remove the files this placed. It never throws.
  remove: () => Promise<void>;
}>;

/**
 * Copy each file the shard's readings were written to into `state/` of the checkout, each verified for the writer it
 * should have. A file that cannot be kept is left out and said; without its opening nothing is kept, because every
 * reading links to it. It never throws, and answers undefined when it placed nothing.
 */
export async function placeShardEvidence(input: {
  root: string;
  // The listener's private state root, absolute.
  stateRoot: string;
  run: ControlRun;
  shard: number;
  opening: RecordedOpening | undefined;
  tasks: readonly Readonly<{ name: string; file: PersistedLedgerFile }>[];
}): Promise<PlacedEvidence | undefined> {
  const { root, stateRoot, opening, tasks } = input;
  // Nothing was written, so no registry is read: a listener that never started left nothing and has already said so.
  if (opening === undefined && tasks.length === 0) return undefined;
  const paths: string[] = [];
  const made: string[] = [];
  let registry: ControlRegistry;
  const place = async (file: ExpectedControlFile, receipt: PersistedLedgerFile): Promise<void> => {
    const absent = !existsSync(join(root, "state", ...receipt.path.split("/")));
    const { path } = await retainVerifiedMachineFile({
      stateRoot, root, registry, file, receipt, hostUnitId: opening?.hostUnitId ?? null,
    });
    paths.push(path);
    if (absent) made.push(path);
  };

  let openingFile: ExpectedControlFile;
  try {
    registry = await loadControlRegistry(join(root, "config"));
    openingFile = nameShardOpening(input.run, input.shard);
    if (opening !== undefined) await place(openingFile, opening.file);
  } catch {
    writeGardenerDiagnostic("GARDENER_RETAIN_FAILED");
    return undefined;
  }
  for (const { name, file } of tasks) {
    try {
      await place(nameShardTask(openingFile, name), file);
    } catch {
      writeGardenerDiagnostic("GARDENER_RETAIN_FAILED");
    }
  }
  if (paths.length === 0) return undefined;
  return {
    day: openingFile.date, paths,
    remove: async () => {
      for (const path of made) {
        try {
          await rm(join(root, ...path.split("/")), { force: true });
        } catch {
          writeGardenerDiagnostic("GARDENER_RETAIN_FAILED");
        }
      }
    },
  };
}
