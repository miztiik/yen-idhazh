/** Settle each reached tenant day, stopping only the owner of a ledger whose evidence failed verification. */
import { COUNCIL_RUN_RECORD_VERSION, CouncilRunRecordSchema, LedgerNameSchema } from "@idhazh/common-contracts";
import type { CouncilRunRecord } from "@idhazh/common-contracts";
import { CouncilLedgerEvidenceRefused, CouncilLedgerSourceCorrupt, writeAtomically } from "@idhazh/ledger-file-writer";
import {
  COUNCIL_DIRECTORY, councilDestination, councilShardSlots, PreparedWorkRefused,
} from "@idhazh/serve-pipeline-apis/council-files";
import type { AdmittedWorkDay } from "./admit-council-artifacts";
import { encodeCouncilRecord } from "./council-preparation-files";
import { measureCouncilSettlement } from "./record-council-judge-task";
import type { sealCouncilBatch } from "./seal-council-delivery";
import { errorName, utcStamp } from "./write-council-events";
import type { CouncilEvents } from "./write-council-events";

type Batch = Awaited<ReturnType<typeof sealCouncilBatch>>;
type Owner = ReturnType<Batch["owner"]>;
export const recordSlot = (record: CouncilRunRecord) => record.work_part_index === null
  ? record.evaluation_step.replaceAll("_", "-") : String(record.work_part_index);

/** What the night's settlement knows so far: the owners whose ledger evidence was refused, and the days owed their records. */
export type NightSettlement = {
  refused: Map<string, { error: string; refused_ledger: NonNullable<CouncilRunRecord["refused_ledger"]> }>;
  settled: { day: AdmittedWorkDay; error?: string }[];
};
export const openNightSettlement = (): NightSettlement => ({ refused: new Map(), settled: [] });

async function writeOutcome(root: string, day: AdmittedWorkDay, record: CouncilRunRecord, rewrite = false) {
  const { cell, trial } = day;
  const { invocation, scratch } = councilShardSlots(cell, trial);
  await writeAtomically(await councilDestination(root,
    `${COUNCIL_DIRECTORY}/${invocation}/${scratch}/outcomes/${cell.judge_id}/${recordSlot(record)}.csv`, rewrite,
  ), encodeCouncilRecord(record));
}

/** An owner whose ledger evidence failed publishes nothing for the night, so what it settled on earlier dates is withdrawn too. */
async function refuseOwner(input: {
  root: string; batch: Batch; night: NightSettlement; tenant: string; error: string;
  refused_ledger: NonNullable<CouncilRunRecord["refused_ledger"]>; allowed: readonly string[];
}) {
  const { root, batch, night, tenant, error, refused_ledger, allowed } = input;
  night.refused.set(tenant, { error, refused_ledger });
  await batch.discard(allowed);
  for (const earlier of night.settled) {
    const { day } = earlier;
    const index = day.records.findIndex(record => record.evaluation_step === "combine_judge_results");
    const settled = day.records[index];
    if (day.cell.judge_id !== tenant || settled?.outcome !== "completed") continue;
    const failedRecord = CouncilRunRecordSchema.parse({
      ...settled, version: COUNCIL_RUN_RECORD_VERSION, outcome: "failed", fault: "raised", refused_ledger,
    });
    await writeOutcome(root, day, failedRecord, true);
    day.records[index] = failedRecord;
    earlier.error = error;
  }
}

export async function settleCouncilDay(input: {
  root: string; env: NodeJS.ProcessEnv; work: readonly AdmittedWorkDay[]; batch: Batch;
  ownerPaths: ReadonlyMap<string, readonly string[]>; findLedgerOwner: (ledger: string) => string | undefined;
  night: NightSettlement; signal: AbortSignal;
  execute: (day: AdmittedWorkDay, save: Owner["save"]) => Promise<boolean>;
  emit: CouncilEvents;
}) {
  const { root, env, work, batch, ownerPaths, findLedgerOwner, night, signal, execute, emit } = input;
  let failed = false;
  for (const day of work) {
    signal.throwIfAborted();
    const { cell, preparation, trial } = day;
    const allowed = ownerPaths.get(cell.judge_id);
    if (allowed === undefined) throw new PreparedWorkRefused("Council settlement owner has no write declaration");
    const owner = batch.owner(cell, trial, allowed);
    failed ||= day.failed;
    const settled: (typeof night.settled)[number] = { day };
    night.settled.push(settled);
    if (preparation !== undefined && preparation.receipt.state !== "failed") {
      const started_at = utcStamp();
      const started = performance.now();
      let outcome: CouncilRunRecord["outcome"] = "nothing_to_do";
      let error = night.refused.get(cell.judge_id)?.error;
      let refused_ledger = night.refused.get(cell.judge_id)?.refused_ledger ?? null;
      if (error === undefined) {
        try {
          const saved = await measureCouncilSettlement({
            root, env, cell, trial, signal,
            execute: () => execute(day, owner.save),
          });
          if (saved) outcome = "completed";
        } catch (cause) {
          signal.throwIfAborted();
          // Only a ledger the failing tenant owns is its own fault; every other integrity failure is the night's.
          const owned = cause instanceof CouncilLedgerEvidenceRefused && findLedgerOwner(cause.ledger) === cell.judge_id;
          if (!owned && (cause instanceof PreparedWorkRefused || cause instanceof CouncilLedgerSourceCorrupt)) throw cause;
          error = errorName(cause);
          if (owned) {
            refused_ledger = LedgerNameSchema.parse(cause.ledger);
            await refuseOwner({ root, batch, night, tenant: cell.judge_id, error, refused_ledger, allowed });
          }
        }
      }
      if (error !== undefined) {
        failed = true;
        outcome = "failed";
        settled.error = error;
        await emit({ event: "diagnostic", kind: "exception", judge_id: cell.judge_id, error,
          ...(refused_ledger === null ? {} : { refused_ledger }) }, "error");
      }
      const record = CouncilRunRecordSchema.parse({
        date: cell.date, run_id: cell.run_id, judge_id: cell.judge_id, evaluation_step: "combine_judge_results",
        work_part_index: null, work_part_count: preparation.receipt.shards, outcome,
        version: COUNCIL_RUN_RECORD_VERSION, fault: error === undefined ? null : "raised", refused_ledger,
        started_at, seconds_spent: (performance.now() - started) / 1_000,
        model_calls: null, tokens_in: null, tokens_out: null, model_seconds: null,
      });
      await writeOutcome(root, day, record);
      day.records.push(record);
    } else {
      await emit({ event: "diagnostic", kind: "exception", judge_id: cell.judge_id,
        error: preparation === undefined ? "CouncilPreparationMissing" : "CouncilPreparationFailed" }, "error");
    }
    await owner.receipt();
  }
  return failed;
}
