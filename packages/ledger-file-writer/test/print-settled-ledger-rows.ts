/** Settles the rows of named cases by the declared strategies and prints what survived, as JSON for the Python differential. */
import { LEDGER_DECLARATIONS, SettleRefused } from "../src";
import type { DoorLedgerDeclaration, LedgerDeclaration, StoredFiles } from "../src";
import { HOST_MODEL_FIELDS, LEGACY_CPU_FIELDS } from "../src/settle/refuse-discarded-host-history";

type Case = {
  name: string;
  ledger: keyof typeof LEDGER_DECLARATIONS;
  files: StoredFiles<object>;
  preserve_history: boolean;
};

const input = await Bun.stdin.json() as { cases: Case[] };
const declarations: Readonly<Record<string, LedgerDeclaration<object>>> = LEDGER_DECLARATIONS;

const results = input.cases.map(({ name, ledger, files, preserve_history }) => {
  const declaration = declarations[ledger] as DoorLedgerDeclaration<object> | undefined;
  if (declaration?.storage !== "door") throw new Error(`${name}: ${ledger} is not a door ledger`);
  // A row's position is its index in the order the cases list the rows, so the Python side can name what survived.
  const positions = new Map<object, number>(files.flat().map((held, index) => [held, index]));
  try {
    const settled = declaration.settle(files, { preserveHistory: preserve_history });
    return {
      name,
      kept: settled.rows.map(held => positions.get(held)),
      dropped_cells: settled.droppedCells,
      unreadable: settled.unreadablePreferences,
    };
  } catch (error) {
    if (!(error instanceof SettleRefused)) throw error;
    return { name, refused: error.reason };
  }
});

const declared = Object.values(declarations).map(declaration => ({
  ledger: declaration.ledger, storage: declaration.storage, key: declaration.key, dateless: declaration.dateless,
  yearly_layout: declaration.yearlyLayout,
}));

process.stdout.write(`${JSON.stringify({
  results, declared,
  host_model_fields: [...HOST_MODEL_FIELDS].sort(), legacy_cpu_fields: [...LEGACY_CPU_FIELDS].sort(),
})}\n`);
