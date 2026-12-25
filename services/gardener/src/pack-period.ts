/** What does the ledger writer answer for one period, once every member it cannot read is taken out of the names it is given? */
import type { GardenerFault, WriterIdentity } from "@idhazh/common-contracts";
import {
  maintainLedgerPeriod,
  type DoorLedgerDeclaration, type PeriodMaintenanceResult, type PeriodRefusal,
} from "@idhazh/ledger-file-writer";
import { judgeRefusedMember } from "./judge-refused-member";
import type { LedgerPeriod } from "./name-ledger-folders";
import { faultOfRefusal, type KeptUnreadable } from "./name-refusal-fault";
import type { LedgerDoor } from "./read-ledger-door";

export type PackedResult = Extract<PeriodMaintenanceResult, { status: "written" | "empty" }>;

export type PeriodPack =
  // `result` is null when no raw file was left to pack, and `carried` says raw files wait for a later wake.
  | Readonly<{ status: "packed"; result: PackedResult | null; unreadable: readonly string[]; carried: boolean }>
  // `read` names the raw files the refused pack had taken up.
  | Readonly<{ status: "refused"; fault: GardenerFault; reason: PeriodRefusal; read: readonly string[] }>;

export type PackPeriodInput<Row extends object> = Readonly<{
  repoRoot: string;
  door: LedgerDoor;
  declaration: DoorLedgerDeclaration<Row>;
  period: LedgerPeriod;
  covers: string;
  raw: readonly string[];
  existing: string | null;
  writer: WriterIdentity;
  stagingRoot: string;
  maxRawFiles: number;
}>;

export async function packPeriod<Row extends object>(input: PackPeriodInput<Row>): Promise<PeriodPack> {
  const { repoRoot, door, declaration, period, covers, existing, writer, stagingRoot } = input;
  let candidates = [...input.raw];
  let places = input.maxRawFiles;
  const unreadable: string[] = [];
  const rowRefused: string[] = [];
  while (places > 0 && candidates.length > 0) {
    const result = await maintainLedgerPeriod({
      root: repoRoot, declaration, registry: door.registryEntry, settings: door.ledgerSettings, period, covers,
      sources: { raw: candidates, compact: existing === null ? [] : [existing] }, maxRawFiles: places, writer, stagingRoot,
    });
    if (result.status === "written" || result.status === "empty") {
      return { status: "packed", result, unreadable, carried: result.carried_over };
    }
    // Raw files are named, so a day is only ever written, empty or refused.
    if (result.status !== "refused") throw new Error(`${covers} of ${declaration.ledger} was answered ${result.status} though raw files were named`);
    const { reason, path } = result;
    const refused = (kept: KeptUnreadable | null, read = [...rowRefused, ...candidates.slice(0, places)]): PeriodPack => (
      { status: "refused", fault: faultOfRefusal(reason, kept), reason, read }
    );
    if (path === null || (path !== existing && !candidates.includes(path))) return refused(null);
    const { unreadable: isUnreadable, footer } = await judgeRefusedMember({ repoRoot, door, declaration, path, reason });
    if (!isUnreadable) return refused(null);
    if (path === existing) return refused("own-file");
    if (declaration.unreadable === "refuse") {
      // A bad footer is refused before any file is loaded, so none was read; bad rows are refused at the first such
      // file. A file name begins with its write instant, so the candidates are already oldest first.
      return refused("kept-raw-file", footer === null ? candidates.slice(0, candidates.indexOf(path) + 1) : []);
    }
    // A file whose rows were refused held one of the day's places; a file refused on its footer never held one.
    if (footer === null) {
      places -= 1;
      rowRefused.push(path);
    }
    candidates = candidates.filter(each => each !== path);
    unreadable.push(path);
  }
  return { status: "packed", result: null, unreadable, carried: candidates.length > 0 };
}
