/** Which topic-tree metrics does config/topic-metrics.json declare, and what does each decide? */
import { z } from "zod";
// Not from `primitives`, which hashes with `node:crypto` and so cannot load in a browser.
import { DateStampSchema } from "../date-stamp.schema";

export const TOPIC_METRICS_REGISTRY_VERSION = "2026-12-29" as const;

export const MetricIdSchema = z.string().max(64).regex(/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/);
export const MetricLevelSchema = z.enum(["story_cluster", "event", "topic", "tree", "judge", "store", "hot_pill"]);
export type MetricLevel = z.infer<typeof MetricLevelSchema>;

const Text = z.string().min(1);

const TargetSchema = z.strictObject({ at_least: z.number().finite().optional(), at_most: z.number().finite().optional() })
  .refine(target => target.at_least !== undefined || target.at_most !== undefined, "A target names a bound")
  .refine(target => target.at_least === undefined || target.at_most === undefined || target.at_least <= target.at_most,
    "A target's floor is not above its ceiling");

export const MetricSchema = z.strictObject({
  id: MetricIdSchema,
  level: MetricLevelSchema,
  name: Text,
  meaning: Text,
  unit: z.enum(["share", "count", "score", "days", "hours", "reports", "stories", "minutes", "milliseconds", "megabytes"]),
  direction: z.enum(["higher", "lower", "band"]),
  target: TargetSchema.nullable(),
  role: z.enum(["climb", "veto", "watch"]),
  /** The score a random answer gets, drawn as the chance line. */
  chance: z.number().gt(0).lt(1).optional(),
  /** A count of what happened in each run, so a day's runs add up instead of averaging. */
  adds_over_runs: z.literal(true).optional(),
  /** The decision the metric informs; a metric that informs none is not collected. */
  informs: Text,
  cost: z.enum(["code", "judged"]),
  /** Cases judged each night; judged metrics only. */
  nightly_sample: z.int().positive().optional(),
  version: DateStampSchema,
}).superRefine((metric, ctx) => {
  const add = (message: string) => ctx.addIssue({ code: "custom", message, path: [metric.id] });
  if ((metric.cost === "judged") !== (metric.nightly_sample !== undefined)) add("Only a judged metric has a nightly sample");
  if (metric.adds_over_runs && metric.unit !== "count") add("Only a count adds up over runs");
  const { target, direction } = metric;
  if (target === null) return;
  const [floor, ceiling] = [target.at_least !== undefined, target.at_most !== undefined];
  if (direction === "higher" && ceiling) add("A higher-is-better target is a floor");
  if (direction === "lower" && floor) add("A lower-is-better target is a ceiling");
  if (direction === "band" && !(floor && ceiling)) add("A band target has a floor and a ceiling");
});
export type Metric = z.infer<typeof MetricSchema>;

export const TopicMetricsRegistrySchema = z.strictObject({
  version: z.literal(TOPIC_METRICS_REGISTRY_VERSION),
  changelog: z.array(z.strictObject({ version: DateStampSchema, change: Text })).min(1).max(5),
  metrics: z.array(MetricSchema).min(1),
  /** Measures considered and left out, with why, so nobody adds one back by accident. */
  not_collected: z.array(z.strictObject({ id: MetricIdSchema, reason: Text })),
}).superRefine((registry, ctx) => {
  if (registry.changelog[0]?.version !== registry.version) {
    ctx.addIssue({ code: "custom", message: "The first changelog entry names this version" });
  }
  const ids = [...registry.metrics, ...registry.not_collected].map(entry => entry.id);
  const twice = ids.filter((id, index) => ids.indexOf(id) !== index);
  if (twice.length > 0) ctx.addIssue({ code: "custom", message: `Declared twice: ${[...new Set(twice)].join(", ")}` });
}).meta({
  version: TOPIC_METRICS_REGISTRY_VERSION,
  readCompatibility: "Holds the committed config/topic-metrics.json.",
  changelog: [
    { version: TOPIC_METRICS_REGISTRY_VERSION, change: "Declare the precision of the merges the judge is asked to confirm." },
    { version: "2026-12-28", change: "Declare the metrics scored on event labels." },
    { version: "2026-12-27", change: "Declare the topic-tree metric registry." },
  ],
});
export type TopicMetricsRegistry = z.infer<typeof TopicMetricsRegistrySchema>;
