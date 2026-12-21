/** File the night's unit events and the venue's record rows once every tenant has settled. */
import { CouncilRunRecordContract } from "@idhazh/common-contracts";
import type { CouncilRunRecord } from "@idhazh/common-contracts";
import type { AdmittedWorkDay } from "./admit-council-artifacts";
import { councilRunLedger } from "./seal-council-delivery";
import type { sealCouncilBatch } from "./seal-council-delivery";
import { recordSlot } from "./settle-council-day";
import type { NightSettlement } from "./settle-council-day";
import type { CouncilEvents } from "./write-council-events";

type Batch = Awaited<ReturnType<typeof sealCouncilBatch>>;
const venueProducer = "council.session";

export async function fileCouncilRecords(input: {
  batch: Batch; venue: string; night: NightSettlement; emit: CouncilEvents; signal: AbortSignal;
}) {
  const { batch, venue, night, emit, signal } = input;
  for (const { day, error } of night.settled) {
    const record = day.records.find(item => item.evaluation_step === "combine_judge_results");
    if (record === undefined) continue;
    await emit({
      event: "unit-finished", date: record.date, run_id: record.run_id, judge_id: record.judge_id,
      evaluation_step: record.evaluation_step, work_part_index: null, work_part_count: record.work_part_count,
      outcome: record.outcome, ...(error === undefined ? {} : { error }),
      ...(record.refused_ledger === null ? {} : { refused_ledger: record.refused_ledger }),
    }, error === undefined ? "info" : "error");
  }
  for (const date of new Set(night.settled.map(({ day }) => day.cell.date))) {
    const active: CouncilRunRecord[] = [];
    let activeDay: AdmittedWorkDay | undefined;
    for (const { day } of night.settled.filter(({ day }) => day.cell.date === date)) {
      signal.throwIfAborted();
      day.records.sort((a, b) => recordSlot(a).localeCompare(recordSlot(b)));
      if (day.trial) {
        const placed = await batch.owner(day.cell, true, [venue]).save(councilRunLedger, CouncilRunRecordContract, day.records, venueProducer);
        await emit({ event: "rows-collected", date, rows: placed ? day.records.length : 0 });
      } else {
        activeDay = day;
        active.push(...day.records);
      }
    }
    if (activeDay !== undefined) {
      const owner = batch.owner(activeDay.cell, false, [venue]);
      const placed = await owner.save(councilRunLedger, CouncilRunRecordContract, active, venueProducer);
      await owner.receipt();
      await emit({ event: "rows-collected", date, rows: placed ? active.length : 0 });
    }
  }
}
