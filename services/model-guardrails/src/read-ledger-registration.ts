/** Which registered raw-and-compact ledger carries one name? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { LedgerRegistration } from "@idhazh/ledger-file-writer";

const RegistrySchema = z.object({
  families: z.array(z.object({
    name: z.string().min(1),
    lifecycle_status: z.enum(["active", "paused", "retired"]),
    ledgers: z.array(z.object({
      name: z.string().min(1),
      grain: z.string().min(1),
      prefix: z.array(z.string().min(1)).nullable(),
    })),
  })),
});

export async function readLedgerRegistration(configRoot: string, ledgerName: string): Promise<LedgerRegistration> {
  const registry = RegistrySchema.parse(JSON.parse(await readFile(join(configRoot, "ledgers.json"), "utf8")));
  const matches = registry.families.flatMap(family =>
    family.ledgers.filter(ledger => ledger.name === ledgerName).map(ledger => ({ family, ledger })),
  );
  const [match] = matches;
  if (matches.length !== 1 || match === undefined || match.ledger.grain !== "raw-and-compact" || match.ledger.prefix === null) {
    throw new Error(`Ledger ${ledgerName} must have one raw-and-compact registration`);
  }
  return {
    name: match.ledger.name,
    family: match.family.name,
    grain: "raw-and-compact",
    prefix: match.ledger.prefix,
    lifecycle_status: match.family.lifecycle_status,
  };
}
