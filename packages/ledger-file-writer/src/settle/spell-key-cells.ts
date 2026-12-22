/** Which strings does a row's business key spell, so two rows holding one record spell the same? */
import type { RowIdentity } from "@idhazh/common-contracts";
import { SettleRefused } from "./settle-refused";

/** The way Python's `str()` spells a cell, which is the way a key was compared: `None`, `True` and `False` included. */
function spellCell(cell: unknown): string | undefined {
  if (cell === null) return "None";
  if (typeof cell === "boolean") return cell ? "True" : "False";
  return typeof cell === "string" || typeof cell === "number" ? String(cell) : undefined;
}

/** A key cell that is absent or is not a scalar cannot name a record, so the declaration and the contract disagree. */
export function spellKeyCells(ledger: RowIdentity["ledger"], row: object, key: readonly string[]): string[] {
  const cells = row as Readonly<Record<string, unknown>>;
  return key.map(name => {
    const spelled = spellCell(cells[name]);
    if (spelled === undefined) throw new SettleRefused("unusable-key-cell", ledger, [name]);
    return spelled;
  });
}
