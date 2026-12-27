/** Which selected tenant owns a ledger: the only one whose own ledgers share the ledger's family? */

// The ledgers each compiled tenant commits. A tenant also owns the rest of their families, which it reads.
export const TENANT_LEDGERS = {
  "guardrails-api": ["canary-verdicts"],
  "similarity-api": ["pair-verdicts", "threshold-history", "topic-tree-verdicts", "topic-metrics"],
} as const;

/** What a night with no loaded tenant knows about ledger owners: none, so no integrity failure belongs to a tenant. */
export const findNoLedgerOwner = (_ledger: string): string | undefined => undefined;

export function openLedgerOwnerFinder(input: {
  familyOf: (ledger: string) => string | undefined; tenants: ReadonlyMap<string, readonly string[]>;
}) {
  const { familyOf, tenants } = input;
  return (ledger: string): string | undefined => {
    const family = familyOf(ledger);
    if (family === undefined) return undefined;
    const owners = [...tenants].filter(([, own]) => own.some(name => familyOf(name) === family));
    return owners.length === 1 ? owners[0]![0] : undefined;
  };
}
