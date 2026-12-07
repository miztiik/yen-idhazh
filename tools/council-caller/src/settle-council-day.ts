/** Record each reached tenant settlement and retain real sibling results after ordinary failures. */
import { COUNCIL_FILE_VERSION, CouncilRunRecordContract, CouncilRunRecordSchema } from "@idhazh/common-contracts";
import type { CouncilRunRecord } from "@idhazh/common-contracts";
import { CouncilLedgerSourceCorrupt, writeAtomically } from "@idhazh/ledger-file-writer";
import {
  COUNCIL_DIRECTORY, councilDestination, councilShardSlots, PreparedWorkRefused,
} from "@idhazh/serve-pipeline-apis/council-files";
import type { AdmittedWorkDay } from "./admit-council-artifacts";
import { encodeCouncilRecord } from "./council-preparation-files";
import { measureCouncilSettlement } from "./record-council-judge-task";
import { councilRunLedger } from "./seal-council-delivery";
import type { sealCouncilBatch } from "./seal-council-delivery";
import { errorName, utcStamp } from "./write-council-events";
import type { CouncilEvents } from "./write-council-events";

type Batch = Awaited<ReturnType<typeof sealCouncilBatch>>;
type Owner = ReturnType<Batch["owner"]>;
const venueProducer = "council.session";
const recordSlot = (record: CouncilRunRecord) => record.work_part_index === null
  ? record.evaluation_step.replaceAll("_", "-") : String(record.work_part_index);

export async function settleCouncilDay(input: {
  root: string; env: NodeJS.ProcessEnv; work: readonly AdmittedWorkDay[]; batch: Batch;
  ownerPaths: ReadonlyMap<string, readonly string[]>; venue: string; signal: AbortSignal;
  execute: (day: AdmittedWorkDay, save: Owner["save"]) => Promise<boolean>;
  emit: CouncilEvents;
}) {
  const { root, env, work, batch, ownerPaths, venue, signal, execute, emit } = input;
  let failed = false;
  const active: CouncilRunRecord[] = [];
  let activeDay: AdmittedWorkDay | undefined;
  for (const day of work) {
    signal.throwIfAborted();
    const { cell, preparation, trial } = day;
    const allowed = ownerPaths.get(cell.judge_id);
    if (allowed === undefined) throw new PreparedWorkRefused("Council settlement owner has no write declaration");
    const owner = batch.owner(cell, trial, allowed);
    failed ||= day.failed;
    if (preparation !== undefined && preparation.receipt.state !== "failed") {
      const started_at = utcStamp();
      const started = performance.now();
      let outcome: CouncilRunRecord["outcome"] = "nothing_to_do";
      let error: string | undefined;
      try {
        const saved = await measureCouncilSettlement({
          root, env, cell, trial, signal,
          execute: () => execute(day, owner.save),
        });
        if (saved) outcome = "completed";
      } catch (cause) {
        signal.throwIfAborted();
        if (cause instanceof PreparedWorkRefused || cause instanceof CouncilLedgerSourceCorrupt) throw cause;
        failed = true;
        outcome = "failed";
        error = errorName(cause);
        await emit({ event: "diagnostic", kind: "exception", judge_id: cell.judge_id, error }, "error");
      }
      const fields = { date: cell.date, run_id: cell.run_id, judge_id: cell.judge_id,
        evaluation_step: "combine_judge_results", work_part_index: null, work_part_count: preparation.receipt.shards, outcome };
      const record = CouncilRunRecordSchema.parse({
        ...fields, version: COUNCIL_FILE_VERSION, fault: error === undefined ? null : "raised",
        started_at, seconds_spent: (performance.now() - started) / 1_000,
        model_calls: null, tokens_in: null, tokens_out: null, model_seconds: null,
      });
      const { invocation, scratch } = councilShardSlots(cell, trial);
      await writeAtomically(await councilDestination(root,
        `${COUNCIL_DIRECTORY}/${invocation}/${scratch}/outcomes/${cell.judge_id}/${recordSlot(record)}.csv`,
      ), encodeCouncilRecord(record));
      day.records.push(record);
      await emit({ event: "unit-finished", ...fields, ...(error === undefined ? {} : { error }) },
        error === undefined ? "info" : "error");
    } else {
      await emit({ event: "diagnostic", kind: "exception", judge_id: cell.judge_id,
        error: preparation === undefined ? "CouncilPreparationMissing" : "CouncilPreparationFailed" }, "error");
    }
    await owner.receipt();
    day.records.sort((a, b) => recordSlot(a).localeCompare(recordSlot(b)));
    if (trial) {
      const placed = await batch.owner(cell, true, [venue]).save(councilRunLedger, CouncilRunRecordContract, day.records, venueProducer);
      await emit({ event: "rows-collected", date: cell.date, rows: placed ? day.records.length : 0 });
    } else {
      activeDay = day;
      active.push(...day.records);
    }
  }
  if (activeDay !== undefined) {
    const owner = batch.owner(activeDay.cell, false, [venue]);
    const placed = await owner.save(councilRunLedger, CouncilRunRecordContract, active, venueProducer);
    await owner.receipt();
    await emit({ event: "rows-collected", date: activeDay.cell.date, rows: placed ? active.length : 0 });
  }
  return failed;
}
