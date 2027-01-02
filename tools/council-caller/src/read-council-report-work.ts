/** Validate the selection, matrix and native preparation facts used to count Council work. */
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { ArtifactFileSchema, COUNCIL_FILE_VERSION, RelPathSchema } from "@idhazh/common-contracts";
import { resolveJudgeDeclarationPath } from "@idhazh/common-contracts/resolve-judge-declaration-path";
import { COUNCIL_DIRECTORY, councilShardSlots, measureBytes, readCouncilFile } from "@idhazh/serve-pipeline-apis/council-files";
import { readCouncilJson, readCouncilSelection } from "./load-council-cell";
import { codePlace, errorName } from "./read-council-report-events";
import { REPORT_BYTES, reportFile, reportText } from "./read-council-report-proof";
import { MatrixCell, ReportInvocation, ReportTenant } from "./council-report-slots";
import type { MatrixCell as Cell } from "./council-report-slots";

type Selection = ReturnType<typeof readCouncilSelection>;
const CouncilRoster = z.object({
  judge_names: z.array(ReportTenant), declaration_paths: z.record(ReportTenant, z.string()).optional(),
  shards: z.int().positive(),
  repair_dates_a_night: z.int().nonnegative(), repair_window_nights: z.int().nonnegative(), first_night: z.iso.date(),
});
const Declaration = z.object({ lifecycle_status: z.enum(["active", "paused", "retired"]), runs_model: z.boolean() });
export type WorkDay = { tenant: string; day: string; width: number; trial: boolean; runsModel: boolean };
const unique = <T>(items: readonly T[]) => new Set(items).size === items.length;
const DAY_MS = 86_400_000;
export const workKey = (tenant: string, day: string) => `${tenant}/${day}`;
export const cellKey = (cell: Cell) => `${workKey(cell.tenant, cell.date)}/${cell.shard}`;

export async function reportSelection(root: string, env: NodeJS.ProcessEnv, invocation: ReportInvocation) {
  if (!env.COUNCIL_SELECTION) return undefined;
  if (Buffer.byteLength(env.COUNCIL_SELECTION) > REPORT_BYTES) throw new Error("Oversized Council selection");
  const selected = readCouncilSelection(env, invocation);
  const roster = CouncilRoster.parse(await readCouncilJson(root, "config/llm_council.json"));
  const declarations = new Map(await Promise.all(roster.judge_names.map(async tenant => [tenant, Declaration.parse(
    await readCouncilJson(root, `config/${resolveJudgeDeclarationPath(roster, tenant)}`))] as const)));
  if (!unique(selected.window) || !selected.window.includes(selected.anchor_date)
    || (env.COUNCIL_PLANNED_DATE && env.COUNCIL_PLANNED_DATE !== selected.anchor_date)
    || !unique(selected.judges.map(judge => judge.tenant))
    || (selected.mode === "manual" && selected.judges.length === 0)) {
    throw new Error("Invalid Council selection scope");
  }
  if (selected.mode === "scheduled") {
    const anchor = Date.parse(selected.anchor_date);
    const floor = Math.max(Date.parse(roster.first_night), anchor - roster.repair_window_nights * DAY_MS);
    const active = roster.judge_names.filter(name => declarations.get(name)?.lifecycle_status === "active");
    if (anchor < floor || selected.window[0] !== selected.anchor_date
      || selected.window.length !== (anchor - floor) / DAY_MS + 1
      || selected.window.slice(1).some((day, index) => Date.parse(day) !== floor + index * DAY_MS)
      || !isDeepStrictEqual(active, selected.judges.map(judge => judge.tenant))) {
      throw new Error("Council scope differs from scheduled bounds");
    }
  }
  for (const judge of selected.judges) {
    const declaration = declarations.get(judge.tenant);
    if (declaration?.lifecycle_status !== judge.status || declaration.runs_model !== (judge.model !== null)
      || judge.shards > roster.shards || !unique(judge.dates) || judge.dates.some(day => !selected.window.includes(day))
      || (selected.mode === "manual" && !isDeepStrictEqual(judge.dates, [selected.anchor_date]))
      || (selected.mode === "scheduled"
        && judge.dates.filter(day => day !== selected.anchor_date).length > roster.repair_dates_a_night)) {
      throw new Error("Council scope differs from a selected judge's declaration");
    }
  }
  return selected;
}

export function reportWorkDays(selected: Selection): WorkDay[] {
  return selected.judges.flatMap(judge => judge.dates.map(day => ({
    tenant: judge.tenant, day, width: judge.shards, trial: judge.status === "paused", runsModel: judge.model !== null,
  })));
}

export function readReportMatrix(matrix: string, days: readonly WorkDay[]) {
  if (Buffer.byteLength(matrix) > REPORT_BYTES) throw new Error("Oversized Council matrix");
  const cells = z.array(MatrixCell).parse(JSON.parse(matrix));
  const allowed = new Map(days.map(day => [workKey(day.tenant, day.day), day]));
  if (!unique(cells.map(cellKey)) || cells.some(cell => {
    const day = allowed.get(workKey(cell.tenant, cell.date));
    return day === undefined || cell.shards !== day.width || cell.runs_model !== day.runsModel;
  })) throw new Error("Council matrix contains duplicate or unauthorized cells");
  return cells;
}

const WorkFiles = z.array(ArtifactFileSchema.safeExtend({ path: RelPathSchema })).refine(files => unique(files.map(file => file.path)));
type WorkFiles = z.infer<typeof WorkFiles>;
const Preparation = ReportInvocation.extend({
  version: z.literal(COUNCIL_FILE_VERSION), judge_id: ReportTenant, date: z.iso.date(),
  state: z.enum(["ready", "no_work", "failed"]), shards: z.int().nonnegative(),
  files: WorkFiles, error: errorName.nullish(), where: codePlace.nullish(),
}).refine(receipt => receipt.state === "ready" ? receipt.shards > 0 && receipt.files.length > 0
  && receipt.error == null && receipt.where == null
  : receipt.shards === 0 && (receipt.state === "failed" ? receipt.files.length === 0 && receipt.error != null
    : receipt.error == null && receipt.where == null));
type Scope = Pick<WorkDay, "tenant" | "day" | "trial" | "width">;
export function reportWorkRoot(invocation: ReportInvocation, day: Scope) {
  return councilShardSlots({
    ...invocation, judge_id: day.tenant, date: day.day, shard: 0, shards: day.width,
  }, day.trial).invocation;
}

async function verifyWorkFiles(root: string, base: string, day: Scope, files: WorkFiles) {
  for (const file of files) {
    const parts = file.path.split("/");
    if (parts[0] === "scratch") parts.shift();
    if (parts.length < 4 || parts[0] !== day.day || parts[2] !== day.tenant
      || ["preparation", "reports", "outcomes"].includes(parts[1]!)) {
      throw new Error("Council work file is outside its judge and UTC day");
    }
    const data = await readCouncilFile(root, `${base}/${file.path}`, file.size_bytes);
    if (measureBytes(data).sha256 !== file.sha256) throw new Error("Council work bytes differ from their receipt");
  }
}

export async function readReportPreparation(root: string, invocation: ReportInvocation, day: Scope, directory = COUNCIL_DIRECTORY) {
  const base = `${directory}/${reportWorkRoot(invocation, day)}`;
  const bytes = await reportFile(root, `${base}/${day.day}/preparation/${day.tenant}/receipt.json`);
  if (bytes === undefined) return undefined;
  const receipt = Preparation.parse(JSON.parse(reportText(bytes)));
  if (receipt.run_id !== invocation.run_id || receipt.attempt !== invocation.attempt
    || receipt.git_sha !== invocation.git_sha || receipt.judge_id !== day.tenant || receipt.date !== day.day
    || (receipt.state === "ready" && receipt.shards !== day.width)) {
    throw new Error("Preparation receipt belongs to another invocation or unit");
  }
  await verifyWorkFiles(root, base, day, receipt.files);
  return receipt.state;
}
export type PreparationState = NonNullable<Awaited<ReturnType<typeof readReportPreparation>>>;

const ShardManifest = ReportInvocation.extend({
  version: z.literal(COUNCIL_FILE_VERSION), judge_id: ReportTenant, date: z.iso.date(),
  shard: MatrixCell.shape.shard, shards: MatrixCell.shape.shards, files: WorkFiles,
});
export async function confirmReportShard(root: string, invocation: ReportInvocation, cell: Cell, day: Scope, directory: string) {
  const base = reportWorkRoot(invocation, day);
  const slot = `${base}/${cell.date}/reports/${cell.tenant}/${cell.shard}.json`;
  const imported = await reportFile(root, `${COUNCIL_DIRECTORY}/${slot}`);
  const bytes = imported ?? await reportFile(root, `${directory}/${slot}`);
  if (bytes === undefined) throw new Error("Successful shard has no verified output manifest");
  const manifest = ShardManifest.parse(JSON.parse(reportText(bytes)));
  if (manifest.run_id !== invocation.run_id || manifest.attempt !== invocation.attempt
    || manifest.git_sha !== invocation.git_sha || manifest.judge_id !== cell.tenant || manifest.date !== cell.date
    || manifest.shard !== cell.shard || manifest.shards !== cell.shards) throw new Error("Foreign Council output manifest");
  // The collector installs a canonical manifest only after validating its complete declared bytes.
  if (imported === undefined) await verifyWorkFiles(root, `${directory}/${base}`, day, manifest.files);
}
