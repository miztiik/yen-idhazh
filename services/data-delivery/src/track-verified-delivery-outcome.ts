/** Which private delivery outcome belongs to the same owned child and HTTP response? */
import { createHash } from "node:crypto";
import { OperationMetadataSchema, Sha256Schema, writeTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import type { ApiDiagnostic } from "@idhazh/serve-pipeline-apis/events";
import { z } from "zod";
import { VerifiedDeliveryFailureCodeSchema } from "./create-delivery-event";
import type { GitDeliveryResult } from "./declare-delivery-contracts";

const OUTCOME_EVENT = "verified_data_delivery_outcome";
const OUTCOME_VERSION = "2026-12-07";
const Failure = VerifiedDeliveryFailureCodeSchema.or(z.enum(["DATA_DELIVERY_INTEGRITY_REFUSED", "DATA_DELIVERY_FAILED"]));
type Failure = z.infer<typeof Failure>;
const Outcome = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("confirmed"), result_sha256: Sha256Schema }),
  z.strictObject({ kind: z.literal("failed"), code: Failure }),
]);
const Evidence = z.strictObject({
  event: z.literal(OUTCOME_EVENT),
  version: z.literal(OUTCOME_VERSION),
  nonce: z.uuid(),
  context: OperationMetadataSchema,
  pushes: z.int().nonnegative(),
  outcome: Outcome,
}).meta({
  version: OUTCOME_VERSION,
  changelog: [{ version: OUTCOME_VERSION, change: "Record actual pushes in an owned verified delivery." }],
  readCompatibility: "Only the current private outcome packet can establish a push count.",
});
type Evidence = z.infer<typeof Evidence>;

function resultDigest(result: GitDeliveryResult): string {
  return createHash("sha256").update(JSON.stringify([
    result.status, result.commit, result.files, [...result.paths].sort(),
  ])).digest("hex");
}

export function verifiedOutcomeEvidence(
  nonce: string, context: OperationMetadata, pushes: number, outcome: GitDeliveryResult | Failure,
) {
  return Evidence.parse({
    event: OUTCOME_EVENT, version: OUTCOME_VERSION, nonce, context, pushes,
    outcome: typeof outcome === "string" ? { kind: "failed", code: outcome }
      : { kind: "confirmed", result_sha256: resultDigest(outcome) },
  });
}

export function trackVerifiedDeliveryOutcome(nonce: string, request: OperationMetadata) {
  let observed: Evidence | "ambiguous" | undefined;
  function matched(trace: string | null) {
    return observed !== undefined && observed !== "ambiguous"
      && writeTraceContext(observed.context).traceparent === trace ? observed : undefined;
  }
  return {
    readDiagnostic(raw: unknown): ApiDiagnostic<never> | undefined {
      if (raw === null || typeof raw !== "object" || !("event" in raw) || raw.event !== OUTCOME_EVENT) {
        return undefined;
      }
      const packet = Evidence.safeParse(raw);
      if (!packet.success) {
        observed = "ambiguous";
        return { kind: "invalid" };
      }
      const { context } = packet.data;
      if (packet.data.nonce === nonce && context.traceId === request.traceId && context.parentSpanId === request.spanId) {
        observed = observed === undefined ? packet.data : "ambiguous";
      }
      // This packet belongs to the owned client, not the operator event log.
      return { kind: "ignored" };
    },
    pushesForResult(trace: string | null, result: GitDeliveryResult): number | undefined {
      const receipt = matched(trace);
      if (receipt?.outcome.kind !== "confirmed" || receipt.outcome.result_sha256 !== resultDigest(result)
        || (receipt.pushes > 0) !== (result.status === "landed")) return undefined;
      return receipt.pushes;
    },
    pushesForFailure(trace: string | null, code: Failure): number | undefined {
      const receipt = matched(trace);
      if (receipt?.outcome.kind !== "failed" || receipt.outcome.code !== code
        || (code === "DATA_DELIVERY_PUSH_REFUSED" || code === "DATA_DELIVERY_LOST") && receipt.pushes === 0) return undefined;
      return receipt.pushes;
    },
  };
}
