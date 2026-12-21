/** Select the named UTC day's ungraded canary runs without loading a model. */
import { z } from "zod";
import { CanaryRunRowSchema, RelPathSchema, SelectedModelSchema } from "@idhazh/common-contracts";
import type { CouncilCell } from "@idhazh/common-contracts";
import { ReasoningSettingSchema } from "@idhazh/common-contracts/reasoning-setting";
import { readCouncilFile } from "@idhazh/serve-pipeline-apis/council-files";
import { GUARDRAILS_JUDGE_ID } from "./declare-prepared-judge-contracts";
import { canaryJsonLine } from "./encode-council-canary-line";
import { JudgeConfigSchema } from "./judge-canaries";
import { councilShardSlots } from "./read-prepared-canary-shard";

const PreparationConfigSchema = JudgeConfigSchema.extend({
  lifecycle_status: JudgeConfigSchema.shape.lifecycle_status.exclude(["retired"]),
  runs_model: z.literal(true),
  models_file: SelectedModelSchema.shape.models_file,
  shards: z.int().min(1).max(8).default(1),
  judge_temperature: JudgeConfigSchema.shape.judge_temperature.default(0),
  max_output_tokens: z.int().min(1).max(32).default(4),
  reasoning: ReasoningSettingSchema.default({ mode: "off" }),
  lookback_days: z.int().min(1).max(30).default(7),
  request_timeout_minutes: z.int().min(1).max(60).default(15),
  prompt_file: RelPathSchema.refine(path => path.startsWith("prompts/")),
  self_checks_file: RelPathSchema.refine(path => path.startsWith("judges/")),
  version: z.iso.date(),
});
const VerdictKeySchema = z.object({
  date: CanaryRunRowSchema.shape.date,
  canary_id: CanaryRunRowSchema.shape.canary_id,
  canary_run_id: CanaryRunRowSchema.shape.run_id,
});
const key = (date: string, run: string, canary: string) => `${date}/${run}/${canary}`;
type ReadLedger = (name: string, dates: readonly string[]) => Promise<{
  rows: Array<{ row: Record<string, unknown> }>; complete: boolean;
}>;

export async function loadGuardrailsPreparation(configRoot: string, readLedger: ReadLedger) {
  const bytes = await readCouncilFile(configRoot, `judges/${GUARDRAILS_JUDGE_ID}.json`);
  const config = PreparationConfigSchema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  if (config.version > new Date().toISOString().slice(0, 10)) throw new Error("Guardrails judge configuration is from the future");

  async function pending(date: string) {
    const runs = await readLedger("canary-runs", [date]);
    if (!runs.complete) throw new Error("Could not establish the day's Guardrails canary runs");
    if (runs.rows.length === 0) return [];
    const verdicts = await readLedger("canary-verdicts", [date]);
    if (!verdicts.complete) throw new Error("Could not establish the day's settled Guardrails verdicts");
    const settled = new Set(verdicts.rows.map(({ row }) => {
      const verdict = VerdictKeySchema.parse(row);
      if (verdict.date !== date) throw new Error("Foreign date in Guardrails verdicts");
      return key(verdict.date, verdict.canary_run_id, verdict.canary_id);
    }));
    return runs.rows.map(({ row }) => CanaryRunRowSchema.parse(row)).filter(row => {
      if (row.date !== date) throw new Error("Foreign date in Guardrails canary runs");
      return !settled.has(key(row.date, row.run_id, row.canary_id));
    });
  }

  return {
    shards: config.shards,
    async schedule(request: { anchor_date: string; window: readonly string[]; max_dates: number; max_older_dates: number }) {
      const window = [...request.window].sort().reverse().slice(0, config.lookback_days);
      const dates = [];
      for (const day of window) if ((await pending(day)).length > 0) dates.push(day);
      const anchor = dates.includes(request.anchor_date) ? [request.anchor_date] : [];
      return [...anchor, ...dates.filter(day => day < request.anchor_date)
        .slice(0, Math.min(request.max_older_dates, request.max_dates - anchor.length))];
    },
    async prepare({ cell, trial }: { cell: CouncilCell; trial: boolean }) {
      if (cell.judge_id !== GUARDRAILS_JUDGE_ID || trial !== (config.lifecycle_status === "paused")) {
        throw new Error("Guardrails preparation requires its selected judge and lifecycle");
      }
      const rows = await pending(cell.date);
      return {
        ready: rows.length > 0,
        files: rows.length === 0 ? [] : [{
          path: councilShardSlots(cell, trial).selection,
          bytes: Buffer.from(rows.map(canaryJsonLine).join(""), "ascii"),
        }],
      };
    },
  };
}
