/** Which named compact period or raw UTC day holds the Council's evidence? */
import { CompactIndexSchema, FileIdNameSchema, compactPeriods } from "@idhazh/common-contracts";
import type { CompactIndex } from "@idhazh/common-contracts";
import { readFile, readdir } from "node:fs/promises";
import type { CouncilLedgerSpec } from "./council-ledger-registration";
import { buildCompactPath, buildRawDayPath, toRelativePath } from "./ledger-paths";
import type { LedgerRegistration } from "./ledger-types";
import { verifyCouncilLedgerFile } from "./read-council-ledger-file";
import { isMissingLedgerPath, regularLedgerPath } from "./regular-ledger-path";

type CompactPeriod = CompactIndex["period"];
type CompactEntry = CompactIndex["entries"][number];
export type CompactSource = { period: CompactPeriod; entry: CompactEntry };
const PRECEDENCE = ["yearly", "monthly", "daily"] as const;
const PATH_FORMATS = [".parquet", ".json"] as const;

export function reportCouncilLedgerGap(ledger: string, input: string, error: unknown) {
  const name = error instanceof Error && /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(error.constructor.name)
    ? error.constructor.name : "LedgerEvidenceUnavailable";
  process.stderr.write(`${JSON.stringify({ event: "council-ledger-evidence-unavailable", ledger, input, error: name })}\n`);
}

function regularPath(root: string, path: string, kind: "file" | "directory") {
  return regularLedgerPath(root, path, kind, () => new Error("Council ledger path is not regular beneath its trusted root"));
}

async function optionalPath(root: string, path: string, kind: "file" | "directory" = "file") {
  try { return await regularPath(root, path, kind); }
  catch (error) {
    if (!isMissingLedgerPath(error)) throw error;
    return undefined;
  }
}

export async function loadCouncilCompactIndexes(root: string, registration: LedgerRegistration) {
  const indexes = await Promise.all(PRECEDENCE.map(async period => {
    try {
      const path = await optionalPath(root, ["compact", ...registration.prefix, "index", `${period}.json`].join("/"));
      if (path === undefined) return undefined;
      const index = CompactIndexSchema.parse(JSON.parse(await readFile(path, "utf8")));
      if (index.ledger !== registration.name || index.period !== period) {
        throw new Error("Council ledger index differs from its declared address");
      }
      return new Map(compactPeriods(index).map(entry => [entry.covers, entry]));
    } catch (error) {
      reportCouncilLedgerGap(registration.name, period, error);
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

export async function readCouncilRawDay(root: string, registration: LedgerRegistration, spec: CouncilLedgerSpec, day: string) {
  const path = toRelativePath(root, buildRawDayPath(root, registration.prefix, day));
  const files: Awaited<ReturnType<typeof verifyCouncilLedgerFile>>[] = [];
  let complete = true;
  try {
    const directory = await optionalPath(root, path, "directory");
    if (directory !== undefined) {
      for (const member of await readdir(directory, { withFileTypes: true })) {
        try {
          if (!member.isFile() || !FileIdNameSchema.safeParse(member.name).success) {
            throw new Error("Council ledger day contains an undeclared member");
          }
          const file = await regularPath(root, `${path}/${member.name}`, "file");
          const fileId = member.name.slice(0, member.name.lastIndexOf("."));
          files.push(await verifyCouncilLedgerFile(await readFile(file), spec, { covers: day, period: null, fileId }));
        } catch (error) {
          reportCouncilLedgerGap(registration.name, day, error);
          complete = false;
        }
      }
    }
  } catch (error) {
    reportCouncilLedgerGap(registration.name, day, error);
    complete = false;
  }
  files.sort(({ envelope: left }, { envelope: right }) =>
    left.written_at_ms - right.written_at_ms || left.file_id.localeCompare(right.file_id),
  );
  return { rows: files.map(file => file.rows), complete };
}

export async function readCouncilCompactSource(
  root: string, registration: LedgerRegistration, spec: CouncilLedgerSpec, { period, entry }: CompactSource,
) {
  const compact = toRelativePath(root, buildCompactPath(root, registration.prefix, {
    tier: "compact", period, covers: entry.covers, builtFrom: 0,
  }));
  const stem = compact.slice(0, -PATH_FORMATS[0].length);
  for (const format of PATH_FORMATS) {
    const path = await optionalPath(root, `${stem}${format}`);
    if (path !== undefined) {
      return (await verifyCouncilLedgerFile(await readFile(path), spec, { ...entry, period })).rows;
    }
  }
  throw new Error("Council ledger compact file is missing");
}
