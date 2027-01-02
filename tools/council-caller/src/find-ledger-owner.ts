/** Which selected tenant owns a ledger: the only one whose own ledgers share the ledger's family? */
import { COUNCIL_JUDGES } from "./judges/register-council-judges";
import type { CouncilWorker } from "./judges/register-council-judges";

// The ledgers each compiled tenant commits. A tenant also owns the rest of their families, which it reads.
export const TENANT_LEDGERS = Object.fromEntries(
  COUNCIL_JUDGES.map(judge => [judge.worker, judge.ledgers]),
) as Record<CouncilWorker, readonly string[]>;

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
