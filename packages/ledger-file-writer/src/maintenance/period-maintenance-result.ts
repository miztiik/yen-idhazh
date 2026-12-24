/** What can maintaining one ledger period answer, and which closed words say why it would not? */
import type { RawAndCompactLedgerName } from "../ledger-declaration";
import type { SettleRefusal } from "../settle/settle-refused";
import type { DroppedCellNotice, UnreadablePreferenceNotice } from "../settle/settled-rows";

export type CompactPeriodName = "daily" | "monthly" | "yearly";

/**
 * Closed words only. `path` beside a refusal is a member the caller named, never text a file carried.
 * - `unreadable-member`: the reader refused a named file's envelope, digest, columns or rows. Whether to move such a file
 *   aside and pack the rest is the caller's decision; if it does, it names the sources again without that file.
 * - `write-too-large`: one write would pass the writer's cell or Arrow-byte limit, so nothing was written; a person has
 *   to stream or split the period.
 * - `read-back`: the file just written did not read back as it was written, so it was not put in place.
 */
export const PERIOD_REFUSALS = [
  "missing-local-member",
  "changed-member",
  "malformed-member",
  "unsupported-member",
  "unreadable-member",
  "overlapping-members",
  "target-conflict",
  "settle-refused",
  "unpackable-rows",
  "file-too-large",
  "write-too-large",
  "write-refused",
  "read-back",
] as const;
export type PeriodRefusal = (typeof PERIOD_REFUSALS)[number];

/** One file the period was built from, as it was when its bytes were first read. */
export type MaintainedSource = Readonly<{
  path: string;
  tier: "raw" | "compact";
  period: CompactPeriodName | null;
  covers: string;
  bytes: number;
  file_sha256: string;
}>;

/** What a settlement noticed and an orchestrator may report: Python logged both. */
export type PeriodNotices = Readonly<{
  droppedCells: readonly DroppedCellNotice[];
  unreadablePreferences: readonly UnreadablePreferenceNotice[];
}>;

type Absorbed = Readonly<{
  /**
   * The target's `file_sha256` when the caller named it or asked for it to be compared, else null; the caller replaces the
   * target only while it still holds.
   */
  expected_target_sha256: string | null;
  /** True when raw files past `maxRawFiles` were left for the next pass. */
  carried_over: boolean;
  input_files: readonly MaintainedSource[];
  /** Every absorbed source but the target, to be deleted only after the compact file is in place. */
  delete_paths: readonly string[];
  notices: PeriodNotices;
}>;

export type PeriodMaintenanceResult = Readonly<{
  ledger: RawAndCompactLedgerName;
  period: CompactPeriodName;
  covers: string;
}> & (
  | (Absorbed & Readonly<{
    status: "written";
    /** Where the file belongs, relative to the root. */
    target_path: string;
    /** Where the file was written, under the staging root; the caller moves it to `target_path`. */
    output_path: string;
    target_file_sha256: string;
    content_sha256: string;
    target_bytes: number;
    row_count: number;
    /** One group per month in a grouped year; one group per chunk for every other file. */
    row_groups: number;
    /** How many files the file was built from, which its footer records. */
    built_from: number;
  }>)
  /** No row: nothing is written, and `delete_paths` holds every source, a target included, because no file takes their place. */
  | (Absorbed & Readonly<{ status: "empty" }>)
  /**
   * The file already at the target holds what the sources give, so nothing is written and `delete_paths` holds every
   * source but the target. Answered only when the caller asked for the target to be compared.
   */
  | (Absorbed & Readonly<{ status: "verified" }>)
  | Readonly<{ status: "unchanged"; reason: "higher-precedence-compact" | "already-current" }>
  | Readonly<{
    status: "refused";
    reason: PeriodRefusal;
    path: string | null;
    /** Beside `settle-refused`: the settlement's own closed word. */
    settle?: SettleRefusal;
  }>
);

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** What a packer decides, before the router names the ledger, the period and the day, month or year it was asked about. */
export type PeriodOutcome = DistributiveOmit<PeriodMaintenanceResult, "ledger" | "period" | "covers">;
