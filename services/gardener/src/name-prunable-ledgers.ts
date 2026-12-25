/** Which ledgers may an operator take days out of, by the word typed, and why is each other one refused? */
import { LedgerNameSchema } from "@idhazh/common-contracts";
import type { TaskPolicy } from "@idhazh/common-contracts";
import type { LedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { LEDGER_DECLARATIONS } from "@idhazh/ledger-file-writer";
import type { DoorLedgerDeclaration, LedgerDeclaration } from "@idhazh/ledger-file-writer";
import { OperatorUsageRefusal } from "./declare-operator-command";
import type { LedgerName } from "./declare-task-function";
import { compactionTaskName } from "./name-compaction-task";

export type PrunableLedger = Readonly<{ word: string; ledger: LedgerName; declaration: DoorLedgerDeclaration<object> }>;

/** Every raw-and-compact ledger of the registry by its word, in word order: the ones a prune takes, and the rest. */
export type LedgerVocabulary = Readonly<{
  allowed: ReadonlyMap<string, PrunableLedger>;
  // Each refused word with the sentence that says why.
  refused: ReadonlyMap<string, string>;
}>;

function ledgerDeclarationOf(ledger: LedgerName): LedgerDeclaration<object> | undefined {
  const declarations: Readonly<Record<string, LedgerDeclaration<object>>> = LEDGER_DECLARATIONS;
  return Object.hasOwn(declarations, ledger) ? declarations[ledger] : undefined;
}

// A string is the reason the ledger is refused. A ledger no compaction declares is refused: nothing then says
// whether its days may go, and a delete is the one answer that cannot be taken back.
function chooseLedger(
  word: string, name: string, catalog: LedgerCatalog, tasks: ReadonlyMap<string, TaskPolicy>,
): PrunableLedger | string {
  const undeclared = "no compaction under config/gardener/ declares it, so nothing says whether a range of its days may be taken out";
  const ledger = LedgerNameSchema.safeParse(name).data;
  if (ledger === undefined) return undeclared;
  const policy = tasks.get(compactionTaskName(ledger, catalog));
  if (policy?.kind !== "compaction" || policy.ledger !== ledger) return undeclared;
  if (policy.prune_refusal !== null) return policy.prune_refusal;
  const declaration = ledgerDeclarationOf(ledger);
  if (declaration === undefined) return "it has no ledger declaration, so nothing here can read its files";
  if (declaration.storage === "planner") return "the planner owns its files and this prune cannot rewrite them";
  return { word, ledger, declaration };
}

/** A word is the registry folder with `/` written `-`, so a ledger that moves moves its word with it. */
export function readLedgerVocabulary(catalog: LedgerCatalog, tasks: ReadonlyMap<string, TaskPolicy>): LedgerVocabulary {
  const allowed = new Map<string, PrunableLedger>();
  const refused = new Map<string, string>();
  const named = catalog.entries.filter(entry => entry.grain === "raw-and-compact")
    .map(entry => ({ word: entry.prefix.replaceAll("/", "-"), name: entry.name }))
    .sort((left, right) => (left.word < right.word ? -1 : 1));
  for (const { word, name } of named) {
    const chosen = chooseLedger(word, name, catalog, tasks);
    if (typeof chosen === "string") refused.set(word, chosen);
    else allowed.set(word, chosen);
  }
  return { allowed, refused };
}

/** The ledger a typed word names. An unknown word and a refused one are different answers, each with its reason. */
export function resolvePrunableLedger(target: string, vocabulary: LedgerVocabulary): PrunableLedger {
  const found = vocabulary.allowed.get(target);
  if (found !== undefined) return found;
  const allowed = [...vocabulary.allowed.keys()].join(", ");
  const reason = vocabulary.refused.get(target);
  if (reason !== undefined) throw new OperatorUsageRefusal(`${target} is refused: ${reason}. This prunes ${allowed}`);
  const refused = [...vocabulary.refused.keys()].join(", ");
  throw new OperatorUsageRefusal(
    `a prune takes the name of a ledger, not '${target}'. A path is never a name here, because a deletion primitive `
    + "that resolved its argument against the file system is the one accident nobody can undo. "
    + `This prunes ${allowed}${refused === "" ? "" : `; ${refused} are refused by name`}`,
  );
}
