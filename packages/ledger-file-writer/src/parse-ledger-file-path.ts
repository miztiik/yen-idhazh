/** Which tier, period, day and file name does one registered ledger file path name? */
import { FileIdNameSchema } from "@idhazh/common-contracts";

export type LedgerFileLocation = Readonly<{
  tier: "raw" | "compact";
  /** Null for a raw file. */
  period: "daily" | "monthly" | "yearly" | null;
  covers: string;
  /** The identifier a raw file's own name carries. */
  fileId?: string;
  suffix: "parquet" | "json";
}>;

const YEAR = /^\d{4}$/;
const TWO_DIGITS = /^\d{2}$/;

function isRealDay(year: string, month: string, day: string): boolean {
  const instant = Date.UTC(Number(year), Number(month) - 1, Number(day));
  const parsed = new Date(instant);
  return !year.startsWith("0000")
    && parsed.getUTCFullYear() === Number(year) && parsed.getUTCMonth() === Number(month) - 1
    && parsed.getUTCDate() === Number(day);
}

function stemOf(name: string): { stem: string; suffix: "parquet" | "json" } | undefined {
  for (const suffix of ["parquet", "json"] as const) {
    if (name.endsWith(`.${suffix}`)) return { stem: name.slice(0, -(suffix.length + 1)), suffix };
  }
  return undefined;
}

/** The location a path names under the ledger's registered prefix, or undefined when it names none. */
export function parseLedgerFilePath(path: string, prefix: readonly string[]): LedgerFileLocation | undefined {
  const segments = path.split("/");
  const tier = segments[0];
  if ((tier !== "raw" && tier !== "compact") || prefix.some((segment, index) => segments[index + 1] !== segment)) {
    return undefined;
  }
  const rest = segments.slice(1 + prefix.length);
  if (tier === "raw") {
    const [year, month, day, name, ...extra] = rest;
    const file = name === undefined ? undefined : stemOf(name);
    if (year === undefined || month === undefined || day === undefined || file === undefined || extra.length > 0
      || !YEAR.test(year) || !TWO_DIGITS.test(month) || !TWO_DIGITS.test(day) || !isRealDay(year, month, day)
      || !FileIdNameSchema.safeParse(name).success) return undefined;
    return { tier, period: null, covers: `${year}-${month}-${day}`, fileId: file.stem, suffix: file.suffix };
  }
  const [period, year, ...tail] = rest;
  if (year === undefined || !YEAR.test(year)) return undefined;
  if (period === "daily") {
    const [month, name, ...extra] = tail;
    const file = name === undefined ? undefined : stemOf(name);
    if (month === undefined || file === undefined || extra.length > 0 || !TWO_DIGITS.test(month)
      || !TWO_DIGITS.test(file.stem) || !isRealDay(year, month, file.stem)) return undefined;
    return { tier, period, covers: `${year}-${month}-${file.stem}`, suffix: file.suffix };
  }
  if (period === "monthly") {
    const [name, ...extra] = tail;
    const file = name === undefined ? undefined : stemOf(name);
    if (file === undefined || extra.length > 0 || !TWO_DIGITS.test(file.stem)
      || !isRealDay(year, file.stem, "01")) return undefined;
    return { tier, period, covers: `${year}-${file.stem}`, suffix: file.suffix };
  }
  if (period === "yearly") {
    const [name, ...extra] = tail;
    const file = name === undefined ? undefined : stemOf(name);
    if (file === undefined || extra.length > 0 || file.stem !== year || year.startsWith("0000")) return undefined;
    return { tier, period, covers: year, suffix: file.suffix };
  }
  return undefined;
}
