/** Which committed settings and published ledgers does one live snapshot read? */
import { join } from "node:path";
import { z } from "zod";
import { CompressionSchema, PositiveCountSchema } from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { LEDGER_DECLARATIONS } from "@idhazh/ledger-file-writer";
import type { LedgerDeclaration, LedgerRegistration, LedgerSettings } from "@idhazh/ledger-file-writer";

const LedgerBlockSchema = z.object({
  ledger: z.object({
    format: z.literal("parquet"), compression_raw: CompressionSchema, compression_compact: CompressionSchema,
    live_branch: z.string().min(1), live_max_tail_days: PositiveCountSchema,
  }),
});

export type LiveLedger = Readonly<{ declaration: LedgerDeclaration<object>; registration: LedgerRegistration }>;
export type LiveSettings = Readonly<{
  branch: string;
  maxTailDays: number;
  writer: LedgerSettings;
  /** Every ledger the Data explorer may publish, ordered by name. */
  ledgers: readonly LiveLedger[];
}>;

const DECLARATIONS: Readonly<Record<string, LedgerDeclaration<object>>> = LEDGER_DECLARATIONS;

const readConfig = (root: string, name: string): Promise<unknown> => Bun.file(join(root, "config", name)).json();

export async function readLiveSettings(root: string): Promise<LiveSettings> {
  const { ledger } = LedgerBlockSchema.parse(await readConfig(root, "idhazh.json"));
  const catalog = parseLedgerCatalog(await readConfig(root, "ledgers.json"));
  const ledgers = catalog.families.flatMap(family => family.ledgers
    .filter(entry => entry.publish_to_data_explorer)
    .map((entry): LiveLedger => {
      const declaration = DECLARATIONS[entry.name];
      if (declaration === undefined) throw new Error(`published ledger ${entry.name} has no settlement declaration`);
      return {
        declaration,
        registration: {
          name: entry.name, family: family.name, grain: "raw-and-compact",
          lifecycle_status: family.lifecycle_status, prefix: entry.prefix.split("/"),
        },
      };
    }));
  ledgers.sort((left, right) => left.registration.name.localeCompare(right.registration.name, "en"));
  return {
    branch: ledger.live_branch,
    maxTailDays: ledger.live_max_tail_days,
    writer: {
      format: ledger.format, compression_raw: ledger.compression_raw, compression_compact: ledger.compression_compact,
    },
    ledgers,
  };
}
