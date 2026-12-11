/** Resolve the worker strategy and how many workers a selection of this size needs. */
import { FeedPartitionConfigSchema } from "@idhazh/common-contracts";
import { z } from "zod";

const StrategySchema = z.enum(["bin-pack", "round-robin", "none"]);
export type PartitionRequest = Readonly<{ strategy?: z.infer<typeof StrategySchema>; shards?: number }>;
export type ResolvedPartitionRequest = Readonly<{ strategy: z.infer<typeof StrategySchema>; shards?: number }>;

/** Validate the request; `shards` is present only when the request or `none` fixes it. */
export function resolvePartitionRequest(
  settings: z.input<typeof FeedPartitionConfigSchema>, request: PartitionRequest = {},
): ResolvedPartitionRequest {
  const config = FeedPartitionConfigSchema.parse(settings);
  const strategy = StrategySchema.parse(request.strategy ?? config.default_strategy);
  const count = request.shards ?? (strategy === "none" ? 1 : undefined);
  if (count === undefined) return { strategy };
  if (!Number.isSafeInteger(count) || count < 1) throw new Error("shards must be a positive safe integer");
  if (strategy === "none") {
    if (count !== 1) throw new Error("none requires an omitted shard count or explicit one");
  } else if (count < config.min_shards || count > config.max_shards) {
    throw new Error(`shards must be within configured bounds ${config.min_shards}..${config.max_shards}`);
  }
  return { strategy, shards: count };
}

/** One worker per `shard_size` selected articles, never fewer than `min_shards` or more than `max_shards`. */
export function deriveDispatchCount(settings: z.input<typeof FeedPartitionConfigSchema>, selected: number): number {
  const { shard_size, min_shards, max_shards } = FeedPartitionConfigSchema.parse(settings);
  return Math.min(max_shards, Math.max(min_shards, Math.ceil(selected / shard_size)));
}
