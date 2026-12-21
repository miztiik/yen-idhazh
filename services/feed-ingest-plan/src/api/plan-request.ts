/** Which API and CLI controls are valid before a feed can be requested? */
import { z } from "zod";
import { PlannerStageRequestSchema } from "@idhazh/common-contracts";
import type { FeedIngestConfig } from "@idhazh/common-contracts";
import { resolvePartitionRequest } from "../partition-article-shards/partition-input";
import { PlanError } from "./plan-error";
export { PlanError } from "./plan-error";
export { describePlanError } from "./plan-failure";

export const PlanControlsSchema = PlannerStageRequestSchema.extend({
  include_selected_urls: z.boolean().optional(),
});
export const PlanRequestSchema = PlanControlsSchema.extend({
  persist_article_text: z.boolean().optional(),
});
export type PlanRequest = z.infer<typeof PlanRequestSchema>;

export function resolveSelectedUrls(request: PlanRequest, config: FeedIngestConfig): boolean {
  return request.include_selected_urls ?? config.response.include_selected_urls;
}

export function resolvePlanRequest(raw: unknown, config: FeedIngestConfig) {
  const request = PlanControlsSchema.parse(raw);
  let partition;
  try {
    partition = resolvePartitionRequest(config.partition, {
      ...(request.partition_strategy === undefined ? {} : { strategy: request.partition_strategy }),
      ...(request.shards === undefined ? {} : { shards: request.shards }),
    });
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    throw new PlanError("INVALID_REQUEST", error.message, "shards");
  }
  return {
    ...request, partition_strategy: partition.strategy,
    ...(partition.shards === undefined ? {} : { shards: partition.shards }),
    article_limit: request.article_limit ?? config.curate_articles.article_limit,
  };
}

export function parseCliRequest(args: readonly string[]) {
  const raw: Record<string, unknown> = {};
  let mode: "cli" | "serve" | undefined;
  const fields = new Set(["article_limit", "shards", "partition_strategy", "include_selected_urls"]);
  for (let index = 0; index < args.length; index++) {
    const token = args[index]!;
    if (token === "--cli" || token === "--serve") {
      if (mode !== undefined) throw new PlanError("INVALID_REQUEST", "choose exactly one mode", "mode");
      mode = token === "--cli" ? "cli" : "serve";
      continue;
    }
    const [flag, inline] = token.split(/=(.*)/s);
    const field = flag!.replace(/^--/, "").replaceAll("-", "_");
    if (!flag!.startsWith("--") || !fields.has(field)) {
      throw new PlanError("INVALID_REQUEST", "unknown CLI control", field);
    }
    if (Object.hasOwn(raw, field)) throw new PlanError("INVALID_REQUEST", "repeated CLI control", field);
    const next = args[index + 1];
    const value = inline ?? (next !== undefined && !next.startsWith("--") ? args[++index]! : "");
    if (field === "include_selected_urls") {
      if (inline === undefined && (next === undefined || next.startsWith("--"))) raw[field] = true;
      else if (value === "true" || value === "false") raw[field] = value === "true";
      else throw new PlanError("INVALID_REQUEST", "Selected URL display requires true or false", field);
      continue;
    }
    raw[field] = value.trim() === "" ? undefined
      : field === "partition_strategy" ? value : Number(value);
  }
  if (mode === undefined) throw new PlanError("INVALID_REQUEST", "choose --cli or --serve", "mode");
  if (mode === "serve" && Object.keys(raw).length) {
    throw new PlanError("INVALID_REQUEST", "serve mode accepts controls in each API request only", "mode");
  }
  return { mode, request: PlanControlsSchema.parse(raw) };
}
