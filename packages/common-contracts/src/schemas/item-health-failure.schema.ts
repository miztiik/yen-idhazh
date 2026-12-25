/** Which stable outcomes can be stored for an item-health row? */
import { z } from "zod";

export const ItemHealthFailureCodeSchema = z.enum([
  "not_attempted", "robots_denied", "robots_unreachable", "blocked_address",
  "http_client_error", "http_rate_limited", "http_server_error", "network_error",
  "no_text", "no_title", "too_short", "not_prose", "boilerplate", "contaminated",
  "paywalled", "unsupported_form", "model_unreachable", "model_refused",
  "model_timed_out", "context_exceeded", "output_truncated", "labels_truncated",
  "bad_shape", "summary_too_short", "length_out_of_range", "copied_source", "leaked_address",
  "shard_out_of_time", "unknown",
]);
export type ItemHealthFailureCode = z.infer<typeof ItemHealthFailureCodeSchema>;

/** Failures that say nothing about the source: ours, the model's, a refusal we honour, or a signal that still publishes. */
export const SOURCE_NEUTRAL_FAILURE_CODES: ReadonlySet<ItemHealthFailureCode> = new Set<ItemHealthFailureCode>([
  "not_attempted", "robots_denied", "robots_unreachable", "blocked_address", "http_rate_limited", "boilerplate",
  "contaminated", "model_unreachable", "model_refused", "model_timed_out", "shard_out_of_time", "context_exceeded",
  "not_prose", "output_truncated", "labels_truncated", "bad_shape", "summary_too_short", "length_out_of_range",
  "copied_source", "leaked_address",
]);

/** A row that reached the digest never counts, whatever code it carries. */
export function countsAgainstSource(row: { outcome: string; code: ItemHealthFailureCode | null }): boolean {
  return row.code !== null && row.outcome !== "ok" && !SOURCE_NEUTRAL_FAILURE_CODES.has(row.code);
}
