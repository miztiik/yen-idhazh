/** What does one reply from a Gardener child mean to its owner: the route's result, a refusal, or a failure? */
import type { z } from "zod";
import { GardenerTaskError, UNEXPECTED_FAILURE_CODE } from "./capture-gardener-failure";
import { GARDENER_ADMISSION_STATUSES, gardenerRefusalStatus, GardenerRefusalSchema } from "./declare-gardener-protocol";
import type { GardenerRefusal } from "./declare-gardener-protocol";

export function readGardenerReply<Result>(status: number, body: unknown, result: z.ZodType<Result>): Result | GardenerRefusal {
  const refusal = GardenerRefusalSchema.safeParse(body);
  if (refusal.success) {
    // A refusal's status is the one its code maps to; a request the child turned away at its door is INPUT with its own.
    const turnedAway = refusal.data.code === "INPUT" && (GARDENER_ADMISSION_STATUSES as readonly number[]).includes(status);
    if (status !== gardenerRefusalStatus(refusal.data.code) && !turnedAway) throw new GardenerTaskError("GARDENER_RESPONSE_STATUS");
    return refusal.data;
  }
  const parsed = result.safeParse(body);
  // A 500 the Gardener did not word is the child's own crash, so the run ends as one and not as a bad reply.
  if (!parsed.success && status === 500) throw new GardenerTaskError(UNEXPECTED_FAILURE_CODE);
  if (!parsed.success) throw new GardenerTaskError("GARDENER_RESPONSE_INVALID", parsed.error);
  if (status !== 200) throw new GardenerTaskError("GARDENER_RESPONSE_STATUS");
  return parsed.data;
}
