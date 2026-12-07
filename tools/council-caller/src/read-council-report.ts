/** Assemble the observations the finalizer may present; the collector remains the decider. */
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { collectorEventFile, reportInvocation, reportSlots } from "./council-report-slots";
import type { MatrixCell, ReportWriter } from "./council-report-slots";
import { cellEvents, readCouncilEvents } from "./read-council-report-events";
import type { CellOutcome, CouncilEvent, Program, Publication, Unit } from "./read-council-report-events";
import { observe, readSealedReport, reportFile } from "./read-council-report-proof";
import type { Evidence } from "./read-council-report-proof";
import {
  cellKey, confirmReportShard, readReportMatrix, readReportPreparation, reportSelection, reportWorkDays, workKey,
} from "./read-council-report-work";
import type { PreparationState, WorkDay } from "./read-council-report-work";

const Result = z.enum(["success", "failure", "cancelled", "skipped"]);
const platformResult = (value: string | undefined) => Result.safeParse(value).data;
const PlatformExit = z.string().regex(/^(0|[1-9]\d{0,2})$/).transform(Number).pipe(z.int().max(255));
const planningPrograms = new Set(["run-identity", "night-plan", "prepare", "matrix"]);
const preparationOutcome = { ready: "completed", no_work: "nothing_to_do", failed: "failed" } as const;
type Proof = NonNullable<Awaited<ReturnType<typeof readSealedReport>>>;
export type ReportSource = { writer: ReportWriter; artifact: string; proof: Evidence<Proof> };
export type JudgingReport = { cell: MatrixCell; report: Evidence<CellOutcome> | { state: "not_dispatched" } };
export type DateReport = WorkDay & {
  prepare: Evidence<Unit>; settle: Unit | undefined; preparation: Evidence<PreparationState>; judging: JudgingReport[];
};

function unitByDate(events: CouncilEvent[], days: readonly WorkDay[], step: Unit["evaluation_step"]) {
  const scope = new Map(days.map(day => [workKey(day.tenant, day.day), day]));
  const units = new Map<string, Unit>();
  for (const event of events) {
    if (event.event !== "unit-finished") continue;
    const key = workKey(event.judge_id, event.date);
    if (!scope.has(key) || units.has(key) || event.evaluation_step !== step) {
      throw new Error("Unexpected or foreign Council phase unit");
    }
    units.set(key, event);
  }
  return units;
}

function planEvents(events: CouncilEvent[], days: WorkDay[], anchor: string | undefined) {
  const units = unitByDate(events, days, "select_judge_work");
  const knownDays = new Set([anchor, ...days.map(day => day.day)]);
  if (events.some(event => event.event === "rows-collected" || event.event === "night-published" || event.event === "publication-observation"
    || (event.event === "program-finished" && !planningPrograms.has(event.program))
    || (event.event === "night-planned" && anchor !== undefined && event.dates.some(day => !knownDays.has(day))))) {
    throw new Error("Unexpected Council planning event");
  }
  return units;
}

function collectorEvents(events: CouncilEvent[], days: WorkDay[], selected: boolean, exit: number | undefined,
  collectorResult: ReturnType<typeof platformResult>) {
  const settled = unitByDate(events, days, "combine_judge_results");
  const dates = [...new Set(days.map(day => day.day))].sort().reverse();
  let final: Program | undefined;
  let publication: Publication | undefined;
  for (const [index, event] of events.entries()) {
    if (event.event === "program-finished") {
      if (event.program !== "publish" || index !== events.length - 1) throw new Error("Unexpected collector exit");
      final = event;
    } else if (event.event === "night-published" || event.event === "publication-observation") {
      if (publication !== undefined || (selected && !isDeepStrictEqual(event.dates, dates))) {
        throw new Error("Unexpected collector publication scope");
      }
      publication = event;
    } else if (event.event !== "diagnostic" && event.event !== "unit-finished"
      && event.event !== "rows-collected" && event.event !== "night-planned") {
      throw new Error("Unexpected Council collector event");
    }
  }
  if (final !== undefined && ((exit !== undefined && final.code !== exit)
    || (publication !== undefined && final.code !== publication.code)
    || (final.code === 0 && (publication === undefined
      || !["landed", "already-on-main", "no-changes"].includes(publication.landing)))
    || (final.code === 2 && publication !== undefined)
    || (final.code === 3 && (publication?.landing !== "refused"
      || publication.event !== "night-published" || publication.pushes === 0)))) {
    throw new Error("Collector terminal evidence contradicts the workflow exit or publication");
  }
  const confirmed = final !== undefined && collectorResult === (final.code === 0 ? "success" : "failure");
  return { settled, final: confirmed ? final : undefined, publication: confirmed ? publication : undefined };
}

export async function readCouncilReport(root: string, env: NodeJS.ProcessEnv) {
  if (env.GITHUB_JOB !== "save_council_results") throw new Error("The Council report belongs to the collecting job");
  const context = reportInvocation(env);
  const { invocation } = context;
  const selected = await observe(() => reportSelection(root, env, invocation));
  const selection = selected.state === "recorded" ? selected.value : undefined;
  const days = selection === undefined ? [] : reportWorkDays(selection);
  const planningResult = platformResult(env.COUNCIL_PLANNING_RESULT);
  const judgingResult = platformResult(env.COUNCIL_UNITS_RESULT);
  const collectorResult = platformResult(env.COUNCIL_COLLECTOR_OUTCOME);
  const exit = PlatformExit.safeParse(env.COUNCIL_COLLECTOR_EXIT).data;
  const source = async (writer: ReportWriter, artifact: string): Promise<ReportSource> =>
    ({ writer, artifact, proof: await observe(() => readSealedReport(root, artifact, invocation, writer)) });
  const anchor = selection?.anchor_date ?? z.iso.date().safeParse(env.COUNCIL_PLANNED_DATE).data;
  const readEvents = async (item: ReportSource) => {
    if (item.proof.state === "invalid") throw new Error("Council event proof was rejected");
    const bytes = item.proof.state === "recorded" ? await item.proof.value.events() : undefined;
    return bytes === undefined ? undefined : readCouncilEvents(bytes, invocation.run_id);
  };
  const collectorOwned = env.COUNCIL_COLLECTOR_FILE_OWNED === "true";
  const [planner, bounds, collector] = await Promise.all([
    source({ job: "draw" }, `council-selection-${anchor ?? ""}`),
    source({ job: "job_bounds" }, `council-bounds-${invocation.run_id}-${invocation.attempt}`),
    observe(async () => {
      const bytes = collectorOwned ? await reportFile(root, collectorEventFile) : undefined;
      return bytes === undefined ? undefined : collectorEvents(
        readCouncilEvents(bytes, invocation.run_id), days, selection !== undefined, exit, collectorResult,
      );
    }),
  ]);
  const [planning, matrix, prepared] = await Promise.all([
    observe(async () => {
      const events = await readEvents(planner);
      return events === undefined ? undefined : planEvents(events, days, anchor);
    }),
    observe(async () => {
      if (selected.state === "invalid") throw new Error("Council selection was rejected");
      if (!env.COUNCIL_MATRIX && judgingResult !== "skipped") return undefined;
      return readReportMatrix(env.COUNCIL_MATRIX || "[]", days);
    }),
    Promise.all(days.map(day => observe(async () => {
      const imported = await readReportPreparation(root, invocation, day);
      return imported ?? (planner.proof.state === "recorded"
        ? await readReportPreparation(root, invocation, day, planner.proof.value.base) : undefined);
    }))),
  ]);
  const admitted = new Map(matrix.state === "recorded" ? matrix.value.map(cell => [cellKey(cell), cell]) : []);
  const accepted = new Set<string>();
  const workerSources: ReportSource[] = [];
  const dates: DateReport[] = [];
  for (const [index, day] of days.entries()) {
    const key = workKey(day.tenant, day.day);
    const preparation = prepared[index]!;
    const original = planning.state === "recorded" ? planning.value.get(key) : undefined;
    const prepare: Evidence<Unit> = preparation.state === "invalid" || planning.state === "invalid"
      ? { state: "invalid" }
      : preparation.state !== "recorded" || original === undefined ? { state: "missing" }
      : original.outcome === preparationOutcome[preparation.value]
        && original.work_part_count === (preparation.value === "no_work" ? 0 : day.width)
        ? { state: "recorded", value: original } : { state: "invalid" };
    const judging: JudgingReport[] = [];
    if (preparation.state === "recorded" && preparation.value === "ready") {
      for (let shard = 0; shard < day.width; shard++) {
        const cell = { tenant: day.tenant, date: day.day, shard, shards: day.width, runs_model: day.runsModel };
        if (matrix.state !== "recorded") {
          judging.push({ cell, report: { state: matrix.state } });
        } else if (!admitted.has(cellKey(cell))) {
          judging.push({ cell, report: { state: "not_dispatched" } });
        } else {
          accepted.add(cellKey(cell));
          const writer = { ...cell, job: "judge" } as const;
          const item = await source(writer, reportSlots(writer).artifact!);
          workerSources.push(item);
          const report = await observe(async () => {
            const events = await readEvents(item);
            if (events === undefined || item.proof.state !== "recorded") return undefined;
            const saved = cellEvents(events, cell);
            if (saved.unit !== undefined && saved.program?.code === 0) {
              await confirmReportShard(root, invocation, cell, day, item.proof.value.base);
            }
            return saved;
          });
          judging.push({ cell, report });
        }
      }
    }
    const settlement = collector.state === "recorded" ? collector.value.settled.get(key) : undefined;
    const settle = (settlement === undefined || preparation.state !== "recorded" || preparation.value === "failed"
      || settlement.work_part_count !== (preparation.value === "ready" ? day.width : 0)) ? undefined : settlement;
    dates.push({ ...day, prepare, preparation, judging, settle });
  }
  return {
    ...context, selected, collector, collectorOwned, exit, planning, dates, workerSources, planner, bounds,
    planningResult, judgingResult, collectorResult,
    invalidPlan: planning.state === "invalid" || selected.state === "invalid" || matrix.state === "invalid"
      || accepted.size < admitted.size || dates.some(day => day.prepare.state === "invalid"),
  };
}

export type CouncilReport = Awaited<ReturnType<typeof readCouncilReport>>;
