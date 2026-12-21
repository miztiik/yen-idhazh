/** Which exact private event bytes corroborate a shard's admission and refusal? */
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { CouncilCellSchema } from "@idhazh/common-contracts";
import type { CouncilCell } from "@idhazh/common-contracts";
import { readCouncilFile } from "@idhazh/serve-pipeline-apis/council-files";

// Control payloads are bounded independently of the judge's input and output files.
export const COUNCIL_INTEGRITY_CONTROL_BYTES = 1024 * 1024;

export async function readCouncilIntegrityBytes(root: string, slot: string, max = COUNCIL_INTEGRITY_CONTROL_BYTES) {
  const info = await lstat(join(root, slot));
  if (!info.isFile() || info.size > max) throw new Error("Invalid Council integrity control file");
  const bytes = await readCouncilFile(root, slot, info.size);
  if (bytes.length !== info.size) throw new Error("Council integrity control file changed while reading");
  return bytes;
}

export const integrityText = (bytes: Uint8Array) => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);

const at = z.iso.datetime({ precision: 3 });
const level = z.enum(["debug", "info", "warning", "error", "critical"]);
const errorName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/);
const codePlace = z.string().regex(/^[A-Za-z_][A-Za-z0-9_.]*:[0-9]+$/).max(256);
const events = z.discriminatedUnion("event", [
  z.strictObject({
    event: z.literal("program-finished"), at, level,
    program: z.enum(["verify-work", "shard"]), code: z.literal([0, 1, 2]), label: z.string(), sentence: z.string(),
  }),
  z.strictObject({
    event: z.literal("diagnostic"), at, level, kind: z.enum(["log", "exception", "refusal"]),
    judge_id: CouncilCellSchema.shape.judge_id.nullish(), error: errorName.nullish(), where: codePlace.nullish(),
  }),
  z.strictObject({
    event: z.literal("unit-finished"), at, level, evaluation_step: z.literal("evaluate_work_part"),
    run_id: CouncilCellSchema.shape.run_id, judge_id: CouncilCellSchema.shape.judge_id, date: CouncilCellSchema.shape.date,
    work_part_index: CouncilCellSchema.shape.shard, work_part_count: CouncilCellSchema.shape.shards,
    outcome: z.literal("failed"), error: errorName, where: codePlace.nullish(),
  }),
]);

const exits = {
  0: { label: "ok", sentence: "every unit finished and the rows landed" },
  1: { label: "failed", sentence: "a unit failed, or the rows did not land (stale or lost)" },
  2: { label: "refused", sentence: "stopped before any unit ran" },
} as const;

export function verifyIntegrityTerminals(bytes: Uint8Array, cell: CouncilCell, claimError: string) {
  const text = integrityText(bytes);
  if (!text.endsWith("\n")) throw new Error("Incomplete Council integrity events");
  const lines = text.replace(/\r?\n$/, "").split(/\r?\n/).map(line => events.parse(JSON.parse(line)));
  const terminal = lines.at(-1);
  if (terminal?.event !== "program-finished" || terminal.program !== "shard" || terminal.code === 0) {
    throw new Error("No Council shard failure terminal");
  }
  const attempted = terminal.code === 1;
  const diagnosticIndex = lines.length - (attempted ? 3 : 2);
  const diagnostic = lines[diagnosticIndex];
  if (diagnostic?.event !== "diagnostic" || diagnostic.error !== claimError
    || diagnostic.kind !== (attempted ? "exception" : "refusal")
    || (diagnostic.judge_id != null && diagnostic.judge_id !== cell.judge_id)) {
    throw new Error("Council mismatch is not bound to the failure terminal");
  }
  if (attempted) {
    const unit = lines.at(-2);
    if (unit?.event !== "unit-finished" || unit.error !== claimError || unit.run_id !== cell.run_id
      || unit.judge_id !== cell.judge_id || unit.date !== cell.date
      || unit.work_part_index !== cell.shard || unit.work_part_count !== cell.shards) {
      throw new Error("Council mismatch terminal has a foreign work unit");
    }
  }
  const prefix = lines.slice(0, diagnosticIndex).filter(line => line.event !== "diagnostic");
  const admission = prefix.length === 1 ? prefix[0] : undefined;
  if (admission?.event !== "program-finished" || admission.program !== "verify-work" || admission.code !== 0
    || [admission, terminal].some(line => line.label !== exits[line.code].label || line.sentence !== exits[line.code].sentence)) {
    throw new Error("Council mismatch lacks its prior verified admission");
  }
}

export function publicationRefusalEvents(run_id: string, dates: string[]) {
  const at = new Date().toISOString();
  return [
    { at, level: "info", event: "night-published", run_id, dates, landing: "integrity-refused", writes: 0, pushes: 0, code: 1 },
    { at, level: "info", event: "program-finished", program: "publish", code: 1, ...exits[1] },
  ].map(event => JSON.stringify(event) + "\n").join("");
}
