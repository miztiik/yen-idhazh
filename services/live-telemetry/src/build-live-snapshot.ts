/** Which live files and index does this checkout hold beyond each ledger's compacted history? */
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { LIVE_INDEX_VERSION, LiveIndexSchema } from "@idhazh/common-contracts";
import type { LiveDayEntry, LiveIndex } from "@idhazh/common-contracts";
import { listDayFiles } from "./list-day-files";
import type { LiveSettings } from "./read-live-settings";
import type { GitRun } from "./run-git";
import { rawDayFolder } from "./select-live-inputs";
import type { LiveInputs } from "./select-live-inputs";
import { settleLiveDay } from "./settle-live-day";

export const LIVE_INDEX_PATH = "state/live/index.json";
/** The run record ledger, left out of change and packing counts so a run cannot count its own record. */
export const SELF_TELEMETRY_LEDGER = "live-telemetry-runs";

export function liveDayPath(prefix: readonly string[], day: string): string {
  return ["state", "live", ...prefix, day.slice(0, 4), day.slice(5, 7), `${day.slice(8, 10)}.parquet`].join("/");
}

export const serializeLiveIndex = (index: LiveIndex): string => `${JSON.stringify(index, null, 2)}\n`;

export type LiveFile = Readonly<{
  ledger: string;
  covers: string;
  /** Where the file sits on the live branch. */
  path: string;
  /** Where this build wrote it. */
  source: string;
  rows: number;
  bytes: number;
  file_sha256: string;
  content_sha256: string;
}>;

export type LiveSnapshot = Readonly<{
  index: LiveIndex;
  indexSource: string;
  files: readonly LiveFile[];
  /** True when every selected input was conclusively handled; expected historical rows need not contribute. */
  complete: boolean;
  consentedLedgerCount: number;
  failedLedgerCount: number;
  setAsideCount: number;
}>;

export type SkippedInput = Readonly<{
  ledger: string;
  day: string | null;
  reason: "unreadable_index" | "unreadable_raw_file" | "day_not_settled";
  paths: readonly string[];
}>;

export async function buildLiveSnapshot(input: {
  root: string;
  /** An empty folder outside the checkout. */
  workspace: string;
  git: GitRun;
  settings: LiveSettings;
  inputs: LiveInputs;
  checkoutSha: string;
  generatedAt: Date;
  /** A written raw file HEAD does not hold yet, such as this run's own record. */
  extraFile: string | null;
  report: (skipped: SkippedInput) => void;
}): Promise<LiveSnapshot> {
  const output = join(input.workspace, "snapshot");
  const files: LiveFile[] = [];
  const ledgers: Record<string, { compact_through: string | null; days: LiveDayEntry[] }> = {};
  const failedLedgers = new Set<string>();
  let setAsideCount = 0;
  let complete = input.inputs.unreadableIndexes.length === 0;
  for (const { ledger, path } of input.inputs.unreadableIndexes) {
    input.report({ ledger, day: null, reason: "unreadable_index", paths: [path] });
  }

  for (const ledger of input.inputs.ledgers) {
    const { name, prefix } = ledger.registration;
    const folders = ledger.days.map(day => rawDayFolder(prefix, day));
    const listings = await listDayFiles(input.git, folders);
    const days: LiveDayEntry[] = [];
    for (const [at, day] of ledger.days.entries()) {
      const listing = listings.get(folders[at]!)!;
      const extra = input.extraFile !== null && input.extraFile.startsWith(`${folders[at]}/`) ? input.extraFile : null;
      const named = extra === null || listing.files.includes(extra) ? listing.files : [...listing.files, extra].sort();
      if (named.length === 0 && listing.skipped.length === 0) continue;
      const settled = named.length === 0
        ? { file: null, unreadable: [], historical: [], failed: false }
        : await settleLiveDay({
          root: input.root, workspace: join(input.workspace, "days", name, day), ledger, writer: input.settings.writer,
          day, files: named, checkoutSha: input.checkoutSha,
        });
      const unreadable = [...listing.skipped, ...settled.unreadable];
      const omitted = [...unreadable, ...settled.historical];
      complete &&= unreadable.length === 0 && !settled.failed;
      if (name !== SELF_TELEMETRY_LEDGER) {
        setAsideCount += unreadable.length;
        if (settled.failed) failedLedgers.add(name);
      }
      if (omitted.length > 0) input.report({ ledger: name, day, reason: "unreadable_raw_file", paths: omitted });
      if (settled.failed) input.report({ ledger: name, day, reason: "day_not_settled", paths: named });
      if (settled.file === null) continue;
      const path = liveDayPath(prefix, day);
      const source = join(output, ...path.split("/"));
      await mkdir(dirname(source), { recursive: true });
      await copyFile(settled.file.path, source);
      const { rows, bytes, file_sha256, content_sha256 } = settled.file;
      files.push({ ledger: name, covers: day, path, source, rows, bytes, file_sha256, content_sha256 });
      days.push({ covers: day, rows, bytes, file_sha256, set_aside: omitted.length });
    }
    if (days.length > 0) ledgers[name] = { compact_through: ledger.compactThrough, days };
  }

  const index = LiveIndexSchema.parse({
    version: LIVE_INDEX_VERSION,
    generated_at_utc: `${input.generatedAt.toISOString().slice(0, 19)}Z`,
    max_tail_days: input.inputs.maxTailDays,
    ledgers,
  });
  const indexSource = join(output, ...LIVE_INDEX_PATH.split("/"));
  await mkdir(dirname(indexSource), { recursive: true });
  await writeFile(indexSource, serializeLiveIndex(index), "utf8");
  return {
    index, indexSource, files, complete,
    consentedLedgerCount: input.inputs.ledgers.filter(each => each.registration.name !== SELF_TELEMETRY_LEDGER).length,
    failedLedgerCount: failedLedgers.size,
    setAsideCount,
  };
}
