/** Which of the files a caller named does one ledger period take, and does each one belong to it? */
import { RelPathSchema } from "@idhazh/common-contracts";
import type { LedgerRegistration } from "../ledger-types";
import { compactPathSegments } from "../ledger-paths";
import { MaintenanceRefusal } from "../maintenance-refusal";
import { parseLedgerFilePath } from "../parse-ledger-file-path";
import { validatePeriod, validateRegistration } from "../registration";
import type { CompactPeriodName } from "./period-maintenance-result";

/** The folder every ledger path hangs under in the repository: Python's `STATE_DIRNAME`, a layout constant. */
export const STATE_DIRECTORY = "state";

/** The enclosing order of the three periods: a file of a higher rank can hold every file of a lower one. */
export const PERIOD_RANK = { daily: 1, monthly: 2, yearly: 3 } as const satisfies Record<CompactPeriodName, number>;

export type NamedRawSource = Readonly<{ path: string; day: string; fileId: string }>;
export type NamedCompactSource = Readonly<{ path: string; period: CompactPeriodName; covers: string }>;

export type NamedPeriodSources = Readonly<{
  /** The path the compact file belongs at, relative to the root. */
  targetPath: string;
  raw: readonly NamedRawSource[];
  compact: readonly NamedCompactSource[];
}>;

export type NameSourcesInput = Readonly<{
  registry: LedgerRegistration;
  period: CompactPeriodName;
  covers: string;
  raw: readonly string[];
  compact: readonly string[];
}>;

/** Where a ledger's compact file for one period belongs, relative to the repository root. */
export function compactTargetPath(prefix: readonly string[], period: CompactPeriodName, covers: string): string {
  return [STATE_DIRECTORY, ...compactPathSegments(prefix, { period, covers })].join("/");
}

function insidePeriod(day: string, covers: string): boolean {
  return day === covers || day.startsWith(`${covers}-`);
}

/**
 * Checks every path the caller named without touching the disk: it is a safe relative path under `state/`, it names a
 * Parquet file of this ledger, and it holds days inside the period. A coarser compact file may be named too, to say the
 * period is already packed into it. Anything else is a typed refusal that echoes only a path the caller named, and only
 * when it is a safe one. A call that is itself wrong (a period that is not a period, a registry that is not this
 * ledger's) is a defect and throws.
 */
export function nameSources(input: NameSourcesInput): NamedPeriodSources {
  const { registry, period, covers } = input;
  validateRegistration(registry.name, registry);
  validatePeriod({ tier: "compact", period, covers, builtFrom: 0 });
  if (period === "monthly" && (Number(covers.slice(5)) < 1 || Number(covers.slice(5)) > 12)) {
    throw new RangeError("covers is not a month");
  }
  const seen = new Set<string>();
  const locate = (path: string) => {
    if (!RelPathSchema.safeParse(path).success) throw new MaintenanceRefusal("malformed-member", null);
    const refuse = (reason: "malformed-member" | "unsupported-member") => new MaintenanceRefusal(reason, path);
    if (seen.has(path)) throw refuse("malformed-member");
    seen.add(path);
    if (!path.startsWith(`${STATE_DIRECTORY}/`)) throw refuse("malformed-member");
    const location = parseLedgerFilePath(path.slice(STATE_DIRECTORY.length + 1), registry.prefix);
    if (location === undefined) throw refuse("malformed-member");
    if (location.suffix !== "parquet") throw refuse("unsupported-member");
    return { location, refuse };
  };

  const raw = input.raw.map((path): NamedRawSource => {
    const { location, refuse } = locate(path);
    if (location.tier !== "raw" || location.fileId === undefined || !insidePeriod(location.covers, covers)) {
      throw refuse("malformed-member");
    }
    return { path, day: location.covers, fileId: location.fileId };
  });

  const compact = input.compact.map((path): NamedCompactSource => {
    const { location, refuse } = locate(path);
    if (location.tier !== "compact" || location.period === null) throw refuse("malformed-member");
    const rank = PERIOD_RANK[location.period];
    const fits = rank > PERIOD_RANK[period] ? covers.startsWith(location.covers)
      : rank === PERIOD_RANK[period] ? location.covers === covers
        : insidePeriod(location.covers, covers);
    if (!fits) throw refuse("malformed-member");
    return { path, period: location.period, covers: location.covers };
  });

  return { targetPath: compactTargetPath(registry.prefix, period, covers), raw, compact };
}
