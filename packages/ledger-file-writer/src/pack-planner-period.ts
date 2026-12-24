/** What does one planner period hold once its named members are read, settled and written to staging? */
import { createHash } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import { resolve } from "node:path";
import { z } from "zod";
import type { PlannerLedgerName } from "@idhazh/common-contracts";
import { CompactLedgerWriteError } from "./compact-ledger-write-error";
import type { PlannerLedgerDeclaration } from "./ledger-declaration";
import type { LedgerPeriod, LedgerRegistration, LedgerRowContract, LedgerSettings } from "./ledger-types";
import { MaintenanceRefusal } from "./maintenance-refusal";
import type { MaintenanceStage } from "./maintenance/period-maintenance-failure";
import type { MaintainedSource, PeriodOutcome } from "./maintenance/period-maintenance-result";
import { daysOfPeriod } from "./period-days";
import { persistLedger } from "./persist-ledger";
import { PlannerLedgerFileError, PlannerUnsupportedFormatError, readPlannerParquet } from "./read-planner-file";
import { compactPeriodFile, regularPlannerPath } from "./read-planner-day-files";
import { isMissingLedgerPath } from "./regular-ledger-path";

/** The raw files of each day and every compact file the period may be built from. */
export type CapturedMembers = Readonly<{ raw: Map<string, string[]>; compact: Set<string> }>;

/** The packer's answer, before the named period's answer widens it. */
type PlannerPackOutcome =
  | Omit<Extract<PeriodOutcome, { status: "written" }>, "row_groups" | "built_from" | "notices">
  | Readonly<{ status: "empty" }>
  | Extract<PeriodOutcome, { status: "unchanged" | "refused" }>;

/** What a planner period needs to know beyond its ledger's declaration. */
export type PlannerPeriodPlan = Readonly<{
  ledger: PlannerLedgerName;
  period: "daily" | "monthly" | "yearly";
  covers: string;
  registration: LedgerRegistration;
  settings: LedgerSettings;
  /** How many raw files one period is built from at most, oldest file name first. */
  maxRawFiles: number;
  /** A directory beneath the root, which exists, where the compact file is written. */
  stagingRoot: string;
}>;

async function verifyMember(
  root: string, path: string, expected?: MaintainedSource, target = false,
): Promise<{ bytes: Uint8Array; file_sha256: string }> {
  const file = await regularPlannerPath(root, path).catch(error => {
    if (isMissingLedgerPath(error)) throw new MaintenanceRefusal("missing-local-member", path);
    if (error instanceof Error && error.name === "PlannerLedgerFileError") {
      throw new MaintenanceRefusal("malformed-member", path);
    }
    throw error;
  });
  const bytes = await readFile(file).catch(error => {
    if (isMissingLedgerPath(error)) throw new MaintenanceRefusal("missing-local-member", path);
    throw error;
  });
  const file_sha256 = createHash("sha256").update(bytes).digest("hex");
  if (expected !== undefined && (bytes.byteLength !== expected.bytes || file_sha256 !== expected.file_sha256)) {
    throw new MaintenanceRefusal(target ? "target-conflict" : "changed-member", path);
  }
  return { bytes, file_sha256 };
}

async function verifySources(root: string, sources: Map<string, MaintainedSource>, targetPath: string) {
  for (const source of sources.values()) {
    await verifyMember(root, source.path, source, source.path === targetPath);
  }
  if (!sources.has(targetPath)) {
    try {
      await regularPlannerPath(root, targetPath);
    } catch (error) {
      if (isMissingLedgerPath(error)) return;
      throw error;
    }
    throw new MaintenanceRefusal("target-conflict", targetPath);
  }
}

function compactRank(period: "daily" | "monthly" | "yearly"): number {
  return period === "yearly" ? 3 : period === "monthly" ? 2 : 1;
}

function rowIsWithin(row: object, period: "daily" | "monthly" | "yearly", covers: string): boolean {
  if (!("date" in row) || typeof row.date !== "string") return false;
  return period === "daily" ? row.date === covers : row.date.startsWith(`${covers}-`);
}

function checkedSource(
  path: string,
  file: Awaited<ReturnType<typeof readPlannerParquet>>,
): MaintainedSource {
  return {
    path,
    tier: file.envelope.tier,
    period: file.envelope.period,
    covers: file.envelope.covers,
    bytes: file.bytes,
    file_sha256: file.file_sha256,
  };
}

export async function readMaintenanceSource<T extends object>(
  root: string, path: string, ledger: PlannerLedgerName, contract: LedgerRowContract<T>,
  sources: Map<string, MaintainedSource>, targetPath: string,
) {
  const expected = sources.get(path);
  const verified = await verifyMember(root, path, expected, path === targetPath);
  const file = await readPlannerParquet(resolve(root, ...path.split("/")), ledger, contract).catch(error => {
    if (error instanceof PlannerUnsupportedFormatError) {
      throw new MaintenanceRefusal("unsupported-member", path);
    }
    throw error;
  });
  if (file.bytes !== verified.bytes.byteLength || file.file_sha256 !== verified.file_sha256) {
    throw new MaintenanceRefusal(path === targetPath ? "target-conflict" : "changed-member", path);
  }
  if (expected === undefined) sources.set(path, checkedSource(path, file));
  return file;
}

/** Reads the staged period back with the reader every consumer uses, before any source may be deleted. */
async function readBackStagedPeriod<T extends object>(
  path: string, plan: PlannerPeriodPlan, contract: LedgerRowContract<T>, contentSha256: string, rowCount: number,
) {
  const file = await readPlannerParquet(path, plan.ledger, contract).catch(error => {
    if (error instanceof PlannerLedgerFileError || error instanceof z.ZodError) {
      throw new CompactLedgerWriteError("read-back", "the written planner file could not be read back", { cause: error });
    }
    throw error;
  });
  if (file.envelope.tier !== "compact" || file.envelope.period !== plan.period || file.envelope.covers !== plan.covers
    || file.envelope.content_sha256 !== contentSha256 || file.rows.length !== rowCount) {
    throw new CompactLedgerWriteError("read-back", "the written planner file differs from what was written");
  }
  return file;
}

/**
 * Reads the named members of one period, settles their rows by the ledger's declaration and writes the compact file
 * under `<stagingRoot>/state`. A refusal for a member that is missing, changed, unsupported or malformed comes back as a
 * value; every other failure is thrown after `onStage` named the step it happened in.
 */
export async function packPlannerPeriod<T extends object>(
  root: string,
  plan: PlannerPeriodPlan,
  declaration: PlannerLedgerDeclaration<T>,
  members: CapturedMembers,
  onStage: (stage: MaintenanceStage) => void,
): Promise<PlannerPackOutcome> {
  const { registration, settings, ledger } = plan;
  const rowContract = declaration.contract;
  const period: Extract<LedgerPeriod, { tier: "compact" }> = {
    tier: "compact", period: plan.period, covers: plan.covers, builtFrom: 0,
  };
  const targetPath = compactPeriodFile(registration, plan.period, plan.covers);
  const days = daysOfPeriod(plan.period, plan.covers);
  const sources = new Map<string, MaintainedSource>();
  const rows: T[] = [];
  let carriedOver = false;
  try {
    onStage("inspect-sources");
    const rawPathsByDay = new Map(
      days.map(day => [day, [...(members.raw.get(day) ?? [])].sort()] as const),
    );
    const rawPaths = [...rawPathsByDay.values()].flat().sort((left, right) => {
      const leftName = left.slice(left.lastIndexOf("/") + 1);
      const rightName = right.slice(right.lastIndexOf("/") + 1);
      return leftName < rightName ? -1 : leftName > rightName ? 1
        : left < right ? -1 : left > right ? 1 : 0;
    });
    const selectedRawPaths = new Set(rawPaths.slice(0, plan.maxRawFiles));
    carriedOver = [...rawPathsByDay.values()].reduce(
      (count, paths) => count + paths.length, 0,
    ) > selectedRawPaths.size;
    onStage("read-sources");
    for (const day of days) {
      for (const candidate of ["yearly", "monthly", "daily"] as const) {
        const covers = candidate === "yearly" ? day.slice(0, 4)
          : candidate === "monthly" ? day.slice(0, 7) : day;
        const path = compactPeriodFile(registration, candidate, covers);
        const jsonPath = path.replace(/\.parquet$/, ".json");
        if (members.compact.has(jsonPath)) {
          throw new MaintenanceRefusal("unsupported-member", jsonPath);
        }
        if (!members.compact.has(path)) continue;
        const file = await readMaintenanceSource(root, path, ledger, rowContract, sources, targetPath);
        if (file.envelope.tier !== "compact" || file.envelope.period !== candidate
          || file.envelope.covers !== covers || file.rows.length === 0
          || file.rows.some(row => !rowIsWithin(row, candidate, covers))) {
          throw new MaintenanceRefusal("malformed-member", path);
        }
        if (compactRank(candidate) > compactRank(plan.period)) {
          return { status: "unchanged", reason: "higher-precedence-compact" };
        }
        rows.push(...file.rows.filter(row => rowIsWithin(row, "daily", day)));
        break;
      }
      for (const path of rawPathsByDay.get(day) ?? []) {
        if (!selectedRawPaths.has(path)) continue;
        const file = await readMaintenanceSource(root, path, ledger, rowContract, sources, targetPath);
        if (file.envelope.tier !== "raw" || file.envelope.covers !== day
          || file.rows.some(row => !rowIsWithin(row, "daily", day))) {
          throw new MaintenanceRefusal("malformed-member", path);
        }
        rows.push(...file.rows);
      }
    }
    await verifySources(root, sources, targetPath);
  } catch (error) {
    if (error instanceof MaintenanceRefusal) {
      return { status: "refused", reason: error.reason, path: error.path };
    }
    if (error instanceof z.ZodError || error instanceof PlannerLedgerFileError) {
      return { status: "refused", reason: "malformed-member", path: null };
    }
    if (isMissingLedgerPath(error)) return { status: "refused", reason: "missing-local-member", path: null };
    throw error;
  }
  const targetSha = sources.get(targetPath)?.file_sha256 ?? null;
  if (rows.length === 0) return { status: "empty" };
  let settled: readonly T[];
  try {
    onStage("settle-rows");
    settled = declaration.settle([rows]);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("conflicting duplicate")) {
      return { status: "refused", reason: "malformed-member", path: null };
    }
    throw error;
  }
  if (targetSha !== null && [...sources.keys()].every(path => path === targetPath)) {
    return { status: "unchanged", reason: "already-current" };
  }
  onStage("write-compact");
  const stagingRoot = resolve(root, plan.stagingRoot);
  const stage = await lstat(stagingRoot).catch(error => {
    if (isMissingLedgerPath(error)) throw new MaintenanceRefusal("missing-local-member", plan.stagingRoot);
    throw error;
  });
  if (!stage.isDirectory() || stage.isSymbolicLink()) {
    throw new MaintenanceRefusal("malformed-member", plan.stagingRoot);
  }
  const [rootPath, actualStage] = await Promise.all([realpath(root), realpath(stagingRoot)]);
  if (actualStage !== resolve(rootPath, plan.stagingRoot)) {
    throw new MaintenanceRefusal("malformed-member", plan.stagingRoot);
  }
  const outputRoot = resolve(stagingRoot, "state");
  const persisted = await persistLedger({
    ledger,
    rowContract,
    outputRoot,
    registryEntry: registration,
    ledgerSettings: settings,
    period,
    rows: settled,
  });
  if (persisted.status !== "written" || persisted.files.length !== 1) {
    if (persisted.status === "empty") return { status: "empty" };
    throw new Error("Planner compact writer returned no file for a nonempty period");
  }
  onStage("verify-output");
  const output = persisted.files[0]!;
  const relativeTarget = output.path;
  if (relativeTarget !== targetPath.replace(/^state\//, "")) {
    throw new Error("Planner compact writer returned an unexpected target path");
  }
  const staged = await readBackStagedPeriod(
    resolve(outputRoot, ...relativeTarget.split("/")), plan, rowContract, output.content_sha256, settled.length,
  );
  try {
    onStage("verify-sources-after-write");
    await verifySources(root, sources, targetPath);
  } catch (error) {
    if (error instanceof MaintenanceRefusal) {
      return { status: "refused", reason: error.reason, path: error.path };
    }
    throw error;
  }
  const deletePaths = [...sources.keys()].filter(path => path !== targetPath);
  return {
    status: "written",
    target_path: targetPath,
    output_path: `${plan.stagingRoot}/state/${relativeTarget}`,
    expected_target_sha256: targetSha,
    target_file_sha256: staged.file_sha256,
    content_sha256: output.content_sha256,
    target_bytes: staged.bytes,
    row_count: settled.length,
    carried_over: carriedOver,
    input_files: [...sources.values()],
    delete_paths: deletePaths,
  };
}
