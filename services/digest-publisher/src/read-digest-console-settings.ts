/** Which execution-revision settings control the digest's console band? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { PublisherBaseSnapshot } from "./publisher-base-snapshot";
import { readPublisherExecutionConfig } from "./prepare-publisher-execution-config";
import type { PublisherExecutionConfig } from "./prepare-publisher-execution-config";

const Appearance = z.object({
  console: z.object({ window_presets: z.array(z.int().positive()).min(2)
    .refine(values => values.every((value, index) => index === 0 || value > values[index - 1]!)) }),
});
const App = z.object({
  run: z.object({ success_floor_pct: z.int().min(0).max(100).default(70) }),
  collect: z.object({
    availability_strikes_before_rest: z.int().positive().default(5),
    reliability_floor: z.number().gt(0).max(1).default(0.5),
    source_yield_alarm_min_decisions: z.int().positive().default(30),
  }),
});
export const DigestConsoleSettingsSchema = z.strictObject({
  version: z.literal("2026-12-19"),
  feed_history_required_days: z.int().positive(),
  decline_rate_floor: z.number().min(0).max(1),
  decline_rate_ceiling: z.number().min(0).max(1),
}).refine(value => value.decline_rate_floor < value.decline_rate_ceiling).meta({
  version: "2026-12-19",
  readCompatibility: "Read the current declaration from the trusted execution revision.",
  changelog: [{ version: "2026-12-19", change: "Declare console band completeness and rate limits." }],
});

export async function readDigestConsoleSettings(input: {
  snapshot: PublisherBaseSnapshot;
  config: PublisherExecutionConfig;
}) {
  const { configRoot } = readPublisherExecutionConfig(input);
  const read = async (name: string) => JSON.parse(await readFile(join(configRoot, name), "utf8")) as unknown;
  const [appearance, app, console] = await Promise.all([
    read("appearance.json").then(value => Appearance.parse(value)),
    read("idhazh.json").then(value => App.parse(value)),
    read("digest-publisher-console.json").then(value => DigestConsoleSettingsSchema.parse(value)),
  ]);
  return {
    settings: {
      windowDays: appearance.console.window_presets.at(-1)!,
      successFloorPct: app.run.success_floor_pct,
      quarantineAfter: app.collect.availability_strikes_before_rest,
      reliabilityFloor: app.collect.reliability_floor,
      minimumDecisions: app.collect.source_yield_alarm_min_decisions,
      declineRateFloor: console.decline_rate_floor,
      declineRateCeiling: console.decline_rate_ceiling,
    },
    requiredFeedDays: console.feed_history_required_days,
  };
}
