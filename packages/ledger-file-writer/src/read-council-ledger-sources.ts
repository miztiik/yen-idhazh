/** Which named compact period or raw UTC day holds the Council's evidence? */
import { CompactIndexSchema, FileIdNameSchema, compactPeriods } from "@idhazh/common-contracts";
import type { CompactIndex } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { CouncilLedgerEvidenceRefused, CouncilLedgerSourceCorrupt, CouncilLedgerSourceMissing } from "./council-ledger-source";
import type { CouncilLedgerSource } from "./council-ledger-source";
import type { CouncilLedgerSpec } from "./council-ledger-registration";
import { buildCompactPath, buildRawDayPath, toRelativePath } from "./ledger-paths";
import type { LedgerRegistration } from "./ledger-types";
import { verifyCouncilLedgerFile } from "./read-council-ledger-file";

type CompactPeriod = CompactIndex["period"];
type CompactEntry = CompactIndex["entries"][number];
export type CompactSource = { period: CompactPeriod; entry: CompactEntry };
const PRECEDENCE = ["yearly", "monthly", "daily"] as const;
const PATH_FORMATS = [".parquet", ".json"] as const;

export function reportCouncilLedgerGap(source: CouncilLedgerSource, ledger: string, input: string, error: unknown) {
  if (source.pinned) {
    if (error instanceof CouncilLedgerSourceMissing || error instanceof CouncilLedgerSourceCorrupt) throw error;
    throw new CouncilLedgerSourceCorrupt("Pinned Council ledger evidence is unreadable", { cause: error });
  }
  const name = error instanceof Error && /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(error.constructor.name)
    ? error.constructor.name : "LedgerEvidenceUnavailable";
  writeEventLine({ event: "council-ledger-evidence-unavailable", ledger, input, error: name });
}

function parseCouncilCompactIndex(bytes: Uint8Array, registration: LedgerRegistration, period: CompactPeriod) {
  try {
    const index = CompactIndexSchema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
    if (index.ledger !== registration.name || index.period !== period) {
      throw new Error("Council ledger index differs from its declared address");
    }
    return new Map(compactPeriods(index).map(entry => [entry.covers, entry]));
  } catch (error) {
    throw new CouncilLedgerEvidenceRefused(registration.name, "Council ledger index failed verification", { cause: error });
  }
}

export async function loadCouncilCompactIndexes(source: CouncilLedgerSource, registration: LedgerRegistration) {
  const indexes = await Promise.all(PRECEDENCE.map(async period => {
    try {
      const bytes = await source.read(["compact", ...registration.prefix, "index", `${period}.json`].join("/"));
      return bytes === undefined ? undefined : parseCouncilCompactIndex(bytes, registration, period);
    } catch (error) {
      reportCouncilLedgerGap(source, registration.name, period, error);
      return null;
    }
  }));
  return {
    complete: indexes.every(index => index === undefined) || indexes.every(index => index instanceof Map),
    sourceFor(day: string): CompactSource | undefined {
      for (const [index, period] of PRECEDENCE.entries()) {
        const covers = period === "yearly" ? day.slice(0, 4) : period === "monthly" ? day.slice(0, 7) : day;
        const entry = indexes[index]?.get(covers);
        if (entry !== undefined) return { period, entry };
      }
      return undefined;
    },
  };
}

export async function readCouncilRawDay(source: CouncilLedgerSource, registration: LedgerRegistration, spec: CouncilLedgerSpec, day: string) {
  const path = toRelativePath(".", buildRawDayPath(".", registration.prefix, day));
  const files: Awaited<ReturnType<typeof verifyCouncilLedgerFile>>[] = [];
  let complete = true;
  try {
    for (const member of await source.members(path)) {
      try {
        if (!FileIdNameSchema.safeParse(member).success) {
          throw new CouncilLedgerEvidenceRefused(registration.name, "Council ledger day contains an undeclared member");
        }
        const bytes = await source.read(`${path}/${member}`);
        if (bytes === undefined) throw new CouncilLedgerSourceMissing("An expected Council raw source is missing");
        const fileId = member.slice(0, member.lastIndexOf("."));
        files.push(await verifyCouncilLedgerFile(bytes, spec, { covers: day, period: null, fileId }));
      } catch (error) {
        reportCouncilLedgerGap(source, registration.name, day, error);
        complete = false;
      }
    }
  } catch (error) {
    reportCouncilLedgerGap(source, registration.name, day, error);
    complete = false;
  }
  files.sort(({ envelope: left }, { envelope: right }) =>
    left.written_at_ms - right.written_at_ms || left.file_id.localeCompare(right.file_id),
  );
  return { rows: files.map(file => file.rows), complete };
}

export async function readCouncilCompactSource(
  source: CouncilLedgerSource, registration: LedgerRegistration, spec: CouncilLedgerSpec, { period, entry }: CompactSource,
) {
  const compact = toRelativePath(".", buildCompactPath(".", registration.prefix, {
    period, covers: entry.covers,
  }));
  const stem = compact.slice(0, -PATH_FORMATS[0].length);
  for (const format of PATH_FORMATS) {
    const bytes = await source.read(`${stem}${format}`);
    if (bytes !== undefined) {
      return (await verifyCouncilLedgerFile(bytes, spec, { ...entry, period })).rows;
    }
  }
  throw new CouncilLedgerSourceMissing("Council ledger compact file is missing");
}
