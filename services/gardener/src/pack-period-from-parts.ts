/** What does one month or year packed from its parts' files give, once every part no build can read is taken out? */
import type { WriterIdentity } from "@idhazh/common-contracts";
import { maintainLedgerPeriod, type DoorLedgerDeclaration, type PeriodRefusal } from "@idhazh/ledger-file-writer";
import { judgeRefusedMember } from "./judge-refused-member";
import type { PackedResult } from "./pack-period";
import type { LedgerDoor } from "./read-ledger-door";

export type PartsPack = Readonly<
  // `result` is null when no part was left to pack.
  | { status: "packed"; result: PackedResult | null; unreadable: readonly string[] }
  // `unreadableKept` says the refused part is one no build can read that the ledger may not move aside; `read` names the
  // parts read before the refusal.
  | { status: "refused"; reason: PeriodRefusal; unreadableKept: boolean; read: readonly string[] }
>;

export type PartsPackInput<Row extends object> = Readonly<{
  repoRoot: string;
  door: LedgerDoor;
  declaration: DoorLedgerDeclaration<Row>;
  period: "monthly" | "yearly";
  covers: string;
  // The parts' files, oldest part first.
  parts: readonly string[];
  writer: WriterIdentity;
  stagingRoot: string;
  maxRawFiles: number;
}>;

export async function packPeriodFromParts<Row extends object>(input: PartsPackInput<Row>): Promise<PartsPack> {
  const { repoRoot, door, declaration, period, covers, writer, stagingRoot, maxRawFiles } = input;
  let parts = [...input.parts];
  const unreadable: string[] = [];
  while (parts.length > 0) {
    const result = await maintainLedgerPeriod({
      root: repoRoot, declaration, registry: door.registryEntry, settings: door.ledgerSettings, period, covers,
      sources: { raw: [], compact: parts }, maxRawFiles, writer, stagingRoot,
    });
    if (result.status === "written" || result.status === "empty") return { status: "packed", result, unreadable };
    // No raw file and no standing target are named, so nothing else is left but a refusal.
    if (result.status !== "refused") throw new Error(`${covers} of ${declaration.ledger} was answered ${result.status} from its parts`);
    const { reason, path } = result;
    const judged = path !== null && parts.includes(path)
      ? await judgeRefusedMember({ repoRoot, door, declaration, path, reason })
      : null;
    if (path === null || judged?.unreadable !== true || declaration.unreadable === "refuse") {
      const unreadableKept = judged?.unreadable === true;
      return {
        status: "refused", reason, unreadableKept,
        read: unreadableKept && path !== null ? input.parts.slice(0, input.parts.indexOf(path) + 1) : input.parts,
      };
    }
    parts = parts.filter(each => each !== path);
    unreadable.push(path);
  }
  return { status: "packed", result: null, unreadable };
}
