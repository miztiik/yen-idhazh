/** Which current Council cells and original planner receipts can corroborate a veto? */
import { z } from "zod";
import {
  CouncilInvocationSchema, CouncilReadyReceiptSchema, RelPathSchema, SlugSchema,
} from "@idhazh/common-contracts";
import type { CouncilCell } from "@idhazh/common-contracts";
import { COUNCIL_DIRECTORY, councilShardSlots, measureBytes } from "@idhazh/serve-pipeline-apis/council-files";
import { readCouncilSelection } from "./load-council-cell";
import {
  COUNCIL_INTEGRITY_CONTROL_BYTES, integrityText, readCouncilIntegrityBytes,
} from "./council-integrity-terminals";

const MatrixCell = z.strictObject({
  tenant: SlugSchema, date: z.iso.date(), shard: z.int().nonnegative(), shards: z.int().positive(), runs_model: z.boolean(),
}).refine(cell => cell.shard < cell.shards);
const Roster = z.object({
  judge_names: z.array(SlugSchema), shards: z.int().positive(), first_night: z.iso.date(),
  repair_dates_a_night: z.int().nonnegative(), repair_window_nights: z.int().nonnegative(),
});
const Declaration = z.object({ lifecycle_status: z.enum(["active", "paused", "retired"]), runs_model: z.boolean() });
const ReadyReceipt = CouncilReadyReceiptSchema.extend({
  files: z.array(CouncilReadyReceiptSchema.shape.files.element.extend({ path: RelPathSchema })).min(1),
});
const Decimal = z.string().regex(/^[1-9]\d*$/).max(16).transform(Number);
const DAY_MS = 86_400_000;
const unique = <T>(items: readonly T[]) => new Set(items).size === items.length;
const readControl = async (root: string, path: string): Promise<unknown> =>
  JSON.parse(integrityText(await readCouncilIntegrityBytes(root, path)));

export const integrityIncoming = `${COUNCIL_DIRECTORY}/incoming`;

export async function readIntegrityAdmission(root: string, env: NodeJS.ProcessEnv) {
  const invocation = CouncilInvocationSchema.parse({
    run_id: env.COUNCIL_RUN_ID, attempt: Decimal.parse(env.GITHUB_RUN_ATTEMPT), git_sha: env.GITHUB_SHA,
  });
  const platform = z.string().regex(/^[1-9]\d*$/).max(32).parse(env.GITHUB_RUN_ID);
  if (!z.iso.date().safeParse(invocation.run_id.slice(0, 10)).success
    || invocation.run_id.slice(11) !== platform || (env.COUNCIL_COMMIT !== undefined && env.COUNCIL_COMMIT !== invocation.git_sha)) {
    throw new Error("Foreign Council collector invocation");
  }
  const matrixJson = env.COUNCIL_MATRIX ?? "[]";
  if ([env.COUNCIL_SELECTION ?? "", matrixJson].some(text => Buffer.byteLength(text) > COUNCIL_INTEGRITY_CONTROL_BYTES)) {
    throw new Error("Oversized Council integrity admission");
  }
  const matrix = z.array(MatrixCell).parse(JSON.parse(matrixJson));
  if (matrix.length === 0) return undefined;
  const selection = readCouncilSelection(env, invocation);
  const roster = Roster.parse(await readControl(root, "config/llm_council.json"));
  const names = selection.judges.map(judge => judge.tenant);
  if (!unique(names) || !unique(selection.window) || !selection.window.includes(selection.anchor_date)
    || (env.COUNCIL_PLANNED_DATE && env.COUNCIL_PLANNED_DATE !== selection.anchor_date)
    || names.some(name => !roster.judge_names.includes(name))) {
    throw new Error("Foreign Council selection");
  }
  const declaredNames = selection.mode === "scheduled" ? roster.judge_names : names;
  const declarations = new Map(await Promise.all(declaredNames.map(async name =>
    [name, Declaration.parse(await readControl(root, `config/judges/${name}.json`))] as const)));
  if (selection.mode === "scheduled") {
    const anchor = Date.parse(selection.anchor_date);
    const floor = Math.max(Date.parse(roster.first_night), anchor - roster.repair_window_nights * DAY_MS);
    const active = declaredNames.filter(name => declarations.get(name)?.lifecycle_status === "active");
    if (anchor < floor || selection.window[0] !== selection.anchor_date
      || selection.window.length !== (anchor - floor) / DAY_MS + 1
      || selection.window.slice(1).some((day, index) => Date.parse(day) !== floor + index * DAY_MS)
      || active.length !== names.length || active.some((name, index) => name !== names[index])) {
      throw new Error("Council selection differs from scheduled bounds");
    }
  }
  for (const judge of selection.judges) {
    const declaration = declarations.get(judge.tenant);
    if (declaration?.lifecycle_status !== judge.status || declaration.runs_model !== (judge.model !== null)
      || judge.shards > roster.shards || !unique(judge.dates) || judge.dates.some(day => !selection.window.includes(day))
      || (selection.mode === "manual" && (judge.dates.length !== 1 || judge.dates[0] !== selection.anchor_date))
      || (selection.mode === "scheduled"
        && judge.dates.filter(day => day !== selection.anchor_date).length > roster.repair_dates_a_night)) {
      throw new Error("Council selection differs from declared judge");
    }
  }
  if (!unique(matrix.map(cell => `${cell.tenant}/${cell.date}/${cell.shard}`))) throw new Error("Duplicate Council matrix cells");
  const cells = matrix.map(({ tenant, date, shard, shards, runs_model }) => {
    const judge = selection.judges.find(item => item.tenant === tenant && item.dates.includes(date));
    if (!judge || shards !== judge.shards || runs_model !== (judge.model !== null)) throw new Error("Foreign Council matrix cell");
    return { cell: { ...invocation, judge_id: tenant, date, shard, shards }, trial: judge.status === "paused" };
  });
  return { invocation, anchor: selection.anchor_date, dates: [...new Set(selection.judges.flatMap(judge => judge.dates))].sort().reverse(), cells };
}

export async function readDeliveredCouncilReadyReceipt(
  root: string, anchor: string, cell: CouncilCell, trial: boolean,
  source?: string,
) {
  const { invocation, receipt } = councilShardSlots(cell, trial);
  const planner = source ?? `${integrityIncoming}/council-selection-${z.iso.date().parse(anchor)}`;
  const bytes = await readCouncilIntegrityBytes(root, `${planner}/${invocation}/${receipt}`);
  const ready = ReadyReceipt.parse(JSON.parse(integrityText(bytes)));
  if (ready.run_id !== cell.run_id || ready.attempt !== cell.attempt || ready.git_sha !== cell.git_sha
    || ready.judge_id !== cell.judge_id || ready.date !== cell.date || ready.shards !== cell.shards
    || !unique(ready.files.map(file => file.path)) || ready.files.some(file => {
      const parts = file.path.replace(/^scratch\//, "").split("/");
      return parts.length < 4 || parts[0] !== cell.date || parts[2] !== cell.judge_id
        || ["preparation", "reports", "outcomes"].includes(parts[1]!);
    })) {
    throw new Error("Original Council preparation differs from admitted cell");
  }
  return { preparedBytes: measureBytes(bytes), receipt: ready };
}
