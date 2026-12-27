/** How do two saved model calls become the ledger's flat call cells? */
import type { Summary } from "@idhazh/common-contracts/schemas/summary";

type Call = NonNullable<Summary["call_1"]>;
const CELLS = ["kind", "input_tokens", "cached_tokens"] as const;

function slotCells(slot: "label" | "summary", call: Call | null): Record<string, number | string | null> {
  return Object.fromEntries(CELLS.map(name => [`${slot}_${name}`, call?.[name] ?? null]));
}

export function flattenCensusCalls(first: Call | null, second: Call | null) {
  const count = Number(first !== null) + Number(second !== null);
  return {
    model_calls: count === 0 ? null : count,
    ...slotCells("label", first),
    ...slotCells("summary", second),
  };
}
