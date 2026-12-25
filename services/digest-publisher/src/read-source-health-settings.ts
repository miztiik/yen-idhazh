/** Which committed knobs decide how the source view judges a source? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { FeedIngestConfigSchema } from "@idhazh/common-contracts";
import type { SourceHealthSettings } from "./build-source-health-view";

const App = z.object({
  collect: z.object({
    reliability_floor: z.number().gt(0).max(1).default(0.5),
    reliability_window_days: z.int().positive().default(30),
    source_yield_min_complete_days: z.int().positive().default(30),
    source_quality_dwell_days: z.int().positive().default(14),
    source_yield_alarm_point: z.number().gt(0).max(1).default(0.5),
    source_yield_alarm_min_decisions: z.int().positive().default(30),
    source_quality_auto_retire: z.boolean().default(false),
  }),
});

export async function readSourceHealthSettings(configRoot: string) {
  const read = async (name: string) => JSON.parse(await readFile(join(configRoot, name), "utf8")) as unknown;
  const [{ collect }, planner] = await Promise.all([
    read("idhazh.json").then(value => App.parse(value)),
    read("feed-ingest-plan.json").then(value => FeedIngestConfigSchema.parse(value)),
  ]);
  const settings: SourceHealthSettings = {
    reliability_floor: collect.reliability_floor, reliability_window_days: collect.reliability_window_days,
    penalty_enabled: planner.curate_articles.source_reliability_penalty_enabled,
    min_complete_days: collect.source_yield_min_complete_days, dwell_days: collect.source_quality_dwell_days,
    alarm_point: collect.source_yield_alarm_point, alarm_min_decisions: collect.source_yield_alarm_min_decisions,
    auto_retire: collect.source_quality_auto_retire,
  };
  return { settings, planner };
}
