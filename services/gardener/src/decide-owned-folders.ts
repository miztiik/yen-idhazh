/** Which repository folders may one declared Gardener task change? */
import type { TaskPolicy } from "@idhazh/common-contracts";
import type { LedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { TaskInputError } from "./declare-task-errors";
import { STATE_DIRNAME, compactFolderOf, foldersOf, rawRootOf, stagedPathOf } from "./name-ledger-folders";

// A task names its own folders. A blanket state root would let one declaration delete another task's ledger.
const BLANKET_STATE_ROOTS: ReadonlySet<string> = new Set(["state", "state/raw", "state/compact"]);

function segmentsOf(path: string): string[] {
  const segments = path.split("/").filter(segment => segment !== "" && segment !== ".");
  return path.startsWith("/") ? ["/", ...segments] : segments;
}

/** Whether `path` is `prefix` or sits inside it, compared by whole path segments and never by string prefix. */
export function containsPath(path: string, prefix: string): boolean {
  const inner = segmentsOf(path);
  const outer = segmentsOf(prefix);
  return outer.length <= inner.length && outer.every((segment, index) => inner[index] === segment);
}

/**
 * The folders this task owns: its declared `owns`, each held to the ledger folders its declaration names.
 * A compaction's ledger folders come from the registry, one pair (raw and compact) for each of its state roots.
 * Any other task names its ledgers in `declared`, and each ledger's own folder is looked up the same way.
 * Config still chooses which of a ledger's folders a task owns, and naming a ledger does not grant its raw
 * writer's folder to a compact-only fixture. A folder outside `state/` is not a ledger's and passes as declared.
 */
export function ownedPrefixes(policy: TaskPolicy, declared: readonly string[], catalog: LedgerCatalog): readonly string[] {
  if (policy.owns.some(folder => BLANKET_STATE_ROOTS.has(folder))) {
    throw new TaskInputError("a task must name its own folders, not a blanket state root");
  }
  const expected: string[] = [];
  if (policy.kind === "compaction") {
    const entry = catalog.require(policy.ledger);
    for (const root of policy.state_roots) {
      if (root !== STATE_DIRNAME && !root.startsWith(`${STATE_DIRNAME}/`)) {
        throw new TaskInputError(`${root} is not a state root: a compaction's roots are state or a folder below it`);
      }
      const folders = foldersOf(entry, root.split("/").slice(1));
      expected.push(rawRootOf(folders), compactFolderOf(folders));
    }
  } else {
    for (const name of declared) expected.push(stagedPathOf(foldersOf(catalog.require(name))));
  }
  if (expected.length === 0) return [...policy.owns];
  return policy.owns.map(folder => {
    if (!containsPath(folder, STATE_DIRNAME) || expected.some(prefix => containsPath(folder, prefix))) return folder;
    throw new TaskInputError(`${folder} is not an owned folder of the task's declared ledgers: ${expected.join(", ")}`);
  });
}
