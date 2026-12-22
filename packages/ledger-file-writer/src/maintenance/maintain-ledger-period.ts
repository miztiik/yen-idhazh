/** Which packer maintains one named ledger period, and what does its answer say? */
import type { WriterIdentity } from "@idhazh/common-contracts";
import type { LedgerDeclaration } from "../ledger-declaration";
import type { LedgerRegistration, LedgerSettings } from "../ledger-types";
import type { WriteLimits } from "../parquet/wasm-write-limits";
import { nameSources } from "./name-period-sources";
import { packDoorPeriod } from "./pack-door-period";
import { packNamedPlannerPeriod } from "./pack-named-planner-period";
import { PeriodMaintenanceFailure } from "./period-maintenance-failure";
import type { MaintenanceStage } from "./period-maintenance-failure";
import type { CompactPeriodName, PeriodMaintenanceResult } from "./period-maintenance-result";
import { refusalOfError } from "./refusal-of-error";

export type MaintainLedgerPeriodInput<Row extends object> = Readonly<{
  /** The repository root. Every source, the target and the staging root are relative to it; no folder is ever listed. */
  root: string;
  declaration: LedgerDeclaration<Row>;
  /** The ledger's registry entry from `config/ledgers.json`. */
  registry: LedgerRegistration;
  settings: LedgerSettings;
  period: CompactPeriodName;
  /** The day, month or year the period covers, in UTC. */
  covers: string;
  /**
   * Every file the period is built from, as POSIX paths from `root` that start with `state/`. The target may be named
   * among the compact files, to say the period starts from it; a compact file of a coarser period says it is packed already.
   */
  sources: Readonly<{ raw: readonly string[]; compact: readonly string[] }>;
  /** How many raw files one day is built from at most (a door ledger), or the whole period (a planner ledger). */
  maxRawFiles: number;
  /** The compaction's own identity, named by the footer of the file it writes. A planner file carries none. */
  writer: WriterIdentity;
  /** A directory beneath `root` that exists; the file is written at `<stagingRoot>/state/compact/...`. */
  stagingRoot: string;
  /** UTC epoch milliseconds the footer records; omitted means the current time. */
  nowMs?: number;
  /** Lowers a year file's byte limit below GitHub's large-file line (50 MiB), which is the limit when omitted. It never raises it. */
  maxYearFileBytes?: number;
  /** Lowers the writer's limits on one write, in cells and in Arrow bytes, below the engine's. It never raises them. A door ledger only. */
  writeLimits?: Partial<WriteLimits>;
  /**
   * What a file at the target that nobody named means. `refuse`, the default, is `target-conflict`; `verify` compares it
   * with what the sources give and answers `verified` when it already holds that. A door ledger only.
   */
  existingTarget?: "refuse" | "verify";
}>;

/**
 * Turns one already-chosen period and its named sources into a verified compact file under the staging root and the
 * exact list of what may be deleted. It decides nothing about which periods exist, their order, marks, indexes, lost or
 * empty days, set-aside, expiry or the budget. A source that changed, vanished, is not regular or cannot be read comes
 * back as a typed refusal naming it; a failure that is not a refusal throws `PeriodMaintenanceFailure`.
 */
export async function maintainLedgerPeriod<Row extends object>(
  input: MaintainLedgerPeriodInput<Row>,
): Promise<PeriodMaintenanceResult> {
  const { declaration, registry, period, covers } = input;
  const subject = { ledger: declaration.ledger, period, covers } as const;
  let stage: MaintenanceStage = "name-sources";
  const onStage = (next: MaintenanceStage) => { stage = next; };
  try {
    if (registry.name !== declaration.ledger) throw new TypeError("the registry entry is not this ledger's");
    const named = nameSources({
      registry, period, covers, raw: input.sources.raw, compact: input.sources.compact,
    });
    const common = {
      root: input.root, registry, settings: input.settings, period, covers, named, maxRawFiles: input.maxRawFiles,
      stagingRoot: input.stagingRoot,
    } as const;
    const outcome = declaration.storage === "door"
      ? await packDoorPeriod({
        ...common, declaration, writer: input.writer, nowMs: input.nowMs, maxYearFileBytes: input.maxYearFileBytes,
        writeLimits: input.writeLimits, existingTarget: input.existingTarget,
      }, onStage)
      : await packNamedPlannerPeriod({ ...common, declaration }, onStage);
    return { ...subject, ...outcome };
  } catch (error) {
    const refusal = refusalOfError(error);
    if (refusal === undefined) throw new PeriodMaintenanceFailure(stage, error);
    return {
      ...subject, status: "refused", reason: refusal.reason, path: refusal.path,
      ...(refusal.settle === undefined ? {} : { settle: refusal.settle }),
    };
  }
}
