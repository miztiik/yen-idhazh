/** Which bounded scorer versions inform the console band's checker changes? */
import { DateStampSchema } from "@idhazh/common-contracts";
import { daysAscending } from "@idhazh/ledger-file-writer";
import { readDayMetricsLedger } from "./read-day-metrics-ledger";

export async function readConsoleCheckerHistory(input: {
  stateRoot: string;
  configRoot: string;
  anchor: string;
  windowDays: number;
}) {
  const anchor = DateStampSchema.parse(input.anchor);
  const end = new Date(`${anchor}T00:00:00Z`);
  if (!Number.isFinite(end.valueOf()) || end.toISOString().slice(0, 10) !== anchor
    || !Number.isSafeInteger(input.windowDays) || input.windowDays < 1) {
    throw new Error("Invalid console checker window");
  }
  const firstDate = new Date(end);
  firstDate.setUTCDate(firstDate.getUTCDate() - input.windowDays + 1);
  const first = firstDate.toISOString().slice(0, 10);
  const earliest = new Date(firstDate);
  earliest.setUTCDate(earliest.getUTCDate() - input.windowDays);
  const prior = new Date(firstDate);
  prior.setUTCDate(prior.getUTCDate() - 1);
  const versions: Record<string, string[]> = {};
  const warnings: Awaited<ReturnType<typeof readDayMetricsLedger>>["warnings"] = [];
  const read = async (date: string) => {
    const result = await readDayMetricsLedger({
      stateRoot: input.stateRoot, configRoot: input.configRoot,
      date, ledger: "summary-quality-evals",
    });
    warnings.push(...result.warnings);
    return result.rows.map(row => row.scorer_version);
  };
  for (const date of daysAscending(first, anchor)) versions[date] = await read(date);
  for (const date of daysAscending(earliest.toISOString().slice(0, 10), prior.toISOString().slice(0, 10)).reverse()) {
    const held = await read(date);
    if (held.some(Boolean)) {
      versions[date] = held;
      break;
    }
  }
  return { first, versions, warnings };
}
