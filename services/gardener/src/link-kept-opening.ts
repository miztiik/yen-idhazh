/** Which opening does a runner's later reading link to, and is it where the machine listener will look for it? */
import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import type { ExpectedControlFile } from "./name-control-evidence";
import { loadControlRegistry, readControlReceipt } from "./read-control-evidence";

/**
 * The unit of the opening the bundle keeps, or null when the bundle keeps none. The listener records a linked reading
 * only beside that opening in its own state, so the opening's very bytes are put there. An opening the bundle cannot
 * vouch for is refused with `ControlEvidenceRefusal`, and nothing is written.
 */
export async function linkKeptOpening(input: {
  /** The checkout the registry is read from, the bundle that keeps the opening and the listener's state root, all absolute. */
  root: string;
  bundleRoot: string;
  stateRoot: string;
  opening: ExpectedControlFile;
}): Promise<{ hostUnitId: string | null }> {
  const registry = await loadControlRegistry(join(input.root, "config"));
  const kept = await readControlReceipt({ root: input.bundleRoot, file: input.opening, registry });
  if (kept === undefined) return { hostUnitId: null };
  // The bundle keeps the file under `state/`, which is the listener's state root.
  const target = join(input.stateRoot, kept.path.slice("state/".length));
  await mkdir(dirname(target), { recursive: true });
  await writeAtomically(target, kept.bytes);
  return { hostUnitId: kept.envelope.unit_id };
}
