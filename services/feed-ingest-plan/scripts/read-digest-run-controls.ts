/** Which controls does a digest run carry beyond the planner's own outputs? */
import { join } from "node:path";
import { AccountingDaySchema, PositiveCountSchema } from "@idhazh/common-contracts";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { z } from "zod";
import { readPlanSettings } from "../src/load-plan-inputs";
import { writeGitHubOutputs } from "./feed-ingest-plan-outputs";

const KEY = "run.shard_timeout_minutes";
const RunBoundSchema = z.object({ run: z.object({ shard_timeout_minutes: PositiveCountSchema }) });

/** A dispatch date, when one is given, must be the UTC day the planner planned. */
export function requirePlannerDay(dispatchDate: string | undefined, plannerDate: string): string {
  const planned = AccountingDaySchema.parse(plannerDate);
  if (dispatchDate === undefined || dispatchDate.trim() === "") return planned;
  if (!AccountingDaySchema.safeParse(dispatchDate).success) {
    throw new Error(`The dispatch date ${JSON.stringify(dispatchDate)} is not a UTC day written YYYY-MM-DD`);
  }
  if (dispatchDate !== planned) {
    throw new Error(`The dispatch date ${dispatchDate} is not the planner's UTC day ${planned}; use assembly recovery for an older edition`);
  }
  return planned;
}

/** Scheduled runs have no inputs, so a blank value runs the scorer. */
export function readFaithfulness(value: string | undefined): "true" | "false" {
  if (value === undefined || value === "") return "true";
  if (value === "true" || value === "false") return value;
  throw new Error("faithfulness must be blank, true or false");
}

/** A value Actions cannot read as a whole number leaves a job with no bound at all. */
export function readShardTimeoutMinutes(config: unknown): number {
  const parsed = RunBoundSchema.safeParse(config);
  if (!parsed.success) throw new Error(`${KEY} must be a whole number of minutes, 1 or more`);
  return parsed.data.run.shard_timeout_minutes;
}

export async function readDigestRunControls(root: string, environment: Record<string, string | undefined>) {
  const { DISPATCH_DATE, PLANNER_DATE, DISPATCH_FAITHFULNESS, GITHUB_OUTPUT } = environment;
  if (!PLANNER_DATE || !GITHUB_OUTPUT) throw new Error("The planner date and the output file are required");
  requirePlannerDay(DISPATCH_DATE, PLANNER_DATE);
  const settings = await readPlanSettings(root);
  const minutes = readShardTimeoutMinutes(await Bun.file(join(root, settings.inputs.extraction)).json());
  await writeGitHubOutputs(GITHUB_OUTPUT, {
    shard_timeout_minutes: String(minutes),
    faithfulness: readFaithfulness(DISPATCH_FAITHFULNESS),
  });
}

if (import.meta.main) {
  try { await readDigestRunControls(process.cwd(), process.env); }
  catch (error) {
    writeLogLine(error instanceof Error ? error.message : "The digest run controls could not be read");
    process.exitCode = 1;
  }
}
