/** Import only the current invocation's named preparation, records and admitted returns. */
import { CouncilShardFilesSchema } from "@idhazh/common-contracts";
import type { CouncilCell, CouncilRunRecord, CouncilSelection } from "@idhazh/common-contracts";
import { similaritySlots } from "@idhazh/content-similarity-judge/prepared";
import { councilShardSlots as guardrailsSlots } from "@idhazh/model-guardrails/prepared-files";
import {
  COUNCIL_DIRECTORY, councilShardSlots, PreparedWorkRefused, readCouncilBytesWithProof,
} from "@idhazh/serve-pipeline-apis/council-files";
import {
  decodeCouncilRecord, optionalCouncilControlFile, preparationSlots, readPreparation,
  validatePreparationRecord, writeNamedFiles,
} from "./council-preparation-files";
import type { PreparedFile } from "./council-preparation-files";
import { councilText } from "./council-invocation";
import { councilIntegrityReceiptSlot } from "./council-integrity-refusal";
import { locateCouncilDownloads } from "./locate-council-downloads";
import type { CouncilWorker } from "./load-council-tenants";
import { cellEvents, readCouncilEvents } from "./read-council-report-events";
import { readReportMatrix, reportWorkDays } from "./read-council-report-work";
import type { MatrixCell } from "./council-report-slots";

type Candidate = { cell: CouncilCell; trial: boolean; worker: CouncilWorker; matrix: MatrixCell };
type Prepared = NonNullable<Awaited<ReturnType<typeof readPreparation>>>;
export type AdmittedReturn = {
  cell: CouncilCell;
  files: ReadonlyMap<string, Buffer>;
  outcome: "completed" | "nothing_to_do" | "stopped_on_deadline";
};
export type AdmittedWorkDay = {
  cell: CouncilCell;
  trial: boolean;
  worker: CouncilWorker;
  preparation?: Prepared;
  records: CouncilRunRecord[];
  returns: AdmittedReturn[];
  failed: boolean;
};
export const cellBundle = (cell: CouncilCell) => `council-metrics-${cell.judge_id}-${cell.date}-${cell.shard}`;
export const plannerBundle = (selection: CouncilSelection) => `council-selection-${selection.anchor_date}`;
export const boundsBundle = (selection: CouncilSelection) => `council-bounds-${selection.run_id}-${selection.attempt}`;
const dayKey = (judge: string, date: string) => `${judge}/${date}`;

function readShardRecord(bytes: Buffer, cell: CouncilCell) {
  const row = decodeCouncilRecord(bytes);
  if (row.run_id !== cell.run_id || row.date !== cell.date || row.judge_id !== cell.judge_id
    || row.evaluation_step !== "evaluate_work_part" || row.work_part_index !== cell.shard || row.work_part_count !== cell.shards) {
    throw new PreparedWorkRefused("The Council record does not belong to the selected shard");
  }
  return row;
}

async function readShard(input: { root: string; base: string; candidate: Candidate; signal: AbortSignal }) {
  const { root, base, candidate: { cell, trial, worker, matrix }, signal } = input;
  const slots = councilShardSlots(cell, trial);
  const relative = `${base}/${slots.invocation}`;
  const [manifestBytes, recordBytes, eventBytes] = await Promise.all([
    optionalCouncilControlFile(root, `${relative}/${slots.manifest}`),
    optionalCouncilControlFile(root, `${relative}/${slots.outcome}`),
    optionalCouncilControlFile(root, `${base}/${slots.event}`),
  ]);
  const record = recordBytes === undefined ? undefined : readShardRecord(recordBytes, cell);
  const returned = new Map<string, Buffer>();
  if (manifestBytes !== undefined) {
    const manifest = CouncilShardFilesSchema.parse(JSON.parse(councilText(manifestBytes)));
    if (manifest.run_id !== cell.run_id || manifest.attempt !== cell.attempt || manifest.git_sha !== cell.git_sha
      || manifest.date !== cell.date || manifest.judge_id !== cell.judge_id || manifest.shard !== cell.shard
      || manifest.shards !== cell.shards) throw new PreparedWorkRefused("Foreign Council output manifest");
    const similarity = similaritySlots(cell, trial);
    const owned = worker === "guardrails-api" ? [guardrailsSlots(cell, trial).verdict] : [similarity.verdict, similarity.runner];
    for (const file of manifest.files) {
      if (!owned.includes(file.path)) throw new PreparedWorkRefused("Council output is not a declared file of its shard");
      returned.set(file.path, await readCouncilBytesWithProof(root, `${relative}/${file.path}`, file));
    }
  }
  let events: ReturnType<typeof cellEvents> = {};
  let validEvents = eventBytes !== undefined;
  if (eventBytes !== undefined) {
    try { events = cellEvents(readCouncilEvents(eventBytes, cell.run_id), matrix); }
    catch { validEvents = false; }
  }
  const code = events.program?.code;
  const reported = events.unit?.outcome;
  const outcome = reported ?? record?.outcome;
  if (record !== undefined && reported !== undefined && record.outcome !== reported) {
    throw new PreparedWorkRefused("Council recorded outcome contradicts its worker terminal");
  }
  if (manifestBytes !== undefined && (outcome === "failed" || code === 2)) {
    throw new PreparedWorkRefused("A refused or failed shard declared completed returns");
  }
  const accepted = manifestBytes !== undefined
    && (outcome === "completed" || outcome === "nothing_to_do" || outcome === "stopped_on_deadline");
  const failed = !accepted || !validEvents || code !== 0 || reported === undefined || record === undefined;
  const admitted = accepted ? { cell, files: returned, outcome } satisfies AdmittedReturn : undefined;
  const files: PreparedFile[] = [];
  const canonical = `${COUNCIL_DIRECTORY}/${slots.invocation}`;
  if (recordBytes !== undefined) {
    files.push({ path: `${canonical}/${slots.outcome}`, bytes: recordBytes });
  }
  if (eventBytes !== undefined && validEvents) files.push({ path: `${COUNCIL_DIRECTORY}/${slots.event}`, bytes: eventBytes });
  if (accepted) {
    for (const [path, bytes] of returned) files.push({ path: `${canonical}/${path}`, bytes });
    files.push({ path: `${canonical}/${slots.manifest}`, bytes: manifestBytes });
  }
  await writeNamedFiles(root, files, signal);
  return { failed, admitted, record };
}

export async function admitCouncilArtifacts(input: {
  root: string; selection: CouncilSelection; matrix: string; workers: ReadonlyMap<string, CouncilWorker>;
  extraMarkers: ReadonlyMap<string, readonly string[]>; signal: AbortSignal;
  veto: (downloads: ReadonlyMap<string, string>) => Promise<void>;
}) {
  const { root, selection, workers, extraMarkers, signal } = input;
  const { run_id, attempt, git_sha } = selection;
  const days = new Map<string, AdmittedWorkDay>();
  for (const judge of selection.judges) {
    const worker = workers.get(judge.tenant);
    if (worker === undefined) throw new PreparedWorkRefused("Selected Council tenant has no settlement worker");
    for (const date of judge.dates) {
      days.set(dayKey(judge.tenant, date), {
        cell: { run_id, attempt, git_sha, date, judge_id: judge.tenant, shard: 0, shards: judge.shards },
        trial: judge.status === "paused", worker, records: [], returns: [], failed: false,
      });
    }
  }
  const candidates = new Map<string, Candidate>();
  for (const matrix of readReportMatrix(input.matrix || "[]", reportWorkDays(selection))) {
    const day = days.get(dayKey(matrix.tenant, matrix.date));
    if (day === undefined) throw new PreparedWorkRefused("Council matrix is outside its selected work");
    const cell = { ...day.cell, shard: matrix.shard };
    const name = cellBundle(cell);
    candidates.set(name, { cell, trial: day.trial, worker: day.worker, matrix });
  }
  const bounds = boundsBundle(selection);
  const markers = new Map<string, readonly string[]>([[bounds, extraMarkers.get(bounds) ?? []]]);
  const planner = plannerBundle(selection);
  markers.set(planner, ["events/planner.jsonl", ...(extraMarkers.get(planner) ?? []), ...Array.from(days.values(), day => {
    const { invocation, receipt } = preparationSlots(day.cell, day.trial);
    return `${invocation}/${receipt}`;
  })]);
  for (const [name, candidate] of candidates) {
    const { invocation, manifest, outcome, event } = councilShardSlots(candidate.cell, candidate.trial);
    markers.set(name, [
      `${invocation}/${manifest}`, `${invocation}/${outcome}`, event, councilIntegrityReceiptSlot(candidate.cell),
      ...(extraMarkers.get(name) ?? []),
    ]);
  }
  const downloads = await locateCouncilDownloads(root, markers);
  await input.veto(downloads);
  const plannerBase = downloads.get(planner);
  if (plannerBase !== undefined) {
    const path = "events/planner.jsonl";
    const events = await optionalCouncilControlFile(root, `${plannerBase}/${path}`);
    if (events !== undefined) {
      await writeNamedFiles(root, [{ path: `${COUNCIL_DIRECTORY}/${path}`, bytes: events }], signal);
    }
  }
  for (const day of days.values()) {
    if (plannerBase !== undefined) {
      const prep = await readPreparation(root, plannerBase, day.cell, day.trial);
      if (prep !== undefined) {
        day.preparation = prep;
        const { invocation, receipt, outcome } = preparationSlots(day.cell, day.trial);
        const record = await optionalCouncilControlFile(root, `${plannerBase}/${invocation}/${outcome}`);
        const installed = [...prep.files, { path: receipt, bytes: prep.receiptBytes }];
        if (record !== undefined) {
          day.records.push(validatePreparationRecord(record, prep.receipt));
          installed.push({ path: outcome, bytes: record });
        }
        await writeNamedFiles(root, installed.map(file => ({
          ...file, path: `${COUNCIL_DIRECTORY}/${invocation}/${file.path}`,
        })), signal);
      }
    }
    day.failed = day.preparation === undefined || day.preparation.receipt.state === "failed" || day.records.length === 0;
    const width = day.preparation?.receipt.shards ?? 0;
    for (let shard = 0; shard < day.cell.shards; shard++) {
      const name = cellBundle({ ...day.cell, shard });
      const candidate = candidates.get(name);
      if (candidate !== undefined && shard >= width) throw new PreparedWorkRefused("Dispatch has no matching ready receipt");
      if (shard >= width) continue;
      const base = downloads.get(name);
      if (candidate === undefined || base === undefined) {
        day.failed = true;
        continue;
      }
      const result = await readShard({ root, base, candidate, signal });
      if (result.admitted !== undefined) day.returns.push(result.admitted);
      if (result.record !== undefined) day.records.push(result.record);
      if (result.failed) day.failed = true;
    }
  }
  return { days: [...days.values()], candidates: [...candidates.values()], downloads };
}
