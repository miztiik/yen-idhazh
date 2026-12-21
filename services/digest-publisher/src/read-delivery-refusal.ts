/** How does an unsuccessful prepared delivery become a safe operator refusal? */
import { PreparedBatchDeliveryError } from "@idhazh/data-delivery";
import { DIGEST_PUBLISH_VERSION, PublishDigestRefusalSchema } from "./declare-publisher-contracts";

export function readDeliveryRefusal(error: unknown) {
  if (!(error instanceof PreparedBatchDeliveryError)) throw error;
  if (error.code === "base_moved") return null;
  if (error.code === "unconfirmed") {
    if (error.pushCount < 1 || error.candidateCommit === null) {
      throw new Error("Unconfirmed delivery has no attempted candidate", { cause: error });
    }
    return PublishDigestRefusalSchema.parse({
      version: DIGEST_PUBLISH_VERSION, status: "refused", code: "UNCONFIRMED",
      candidate_commit: error.candidateCommit,
    });
  }
  if (error.code === "cancelled" && error.pushCount !== 0) {
    throw new Error("A cancelled delivery cannot hide an attempted push", { cause: error });
  }
  return PublishDigestRefusalSchema.parse({
    version: DIGEST_PUBLISH_VERSION, status: "refused",
    code: error.code === "cancelled" ? "CANCELLED" : "DELIVERY",
  });
}
