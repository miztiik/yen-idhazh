/** What bounded receipt describes the prepared publication without authorizing it? */
import { createHash } from "node:crypto";
import { PreparedDeliveryBatchSchema } from "@idhazh/data-delivery";
import { DIGEST_PUBLISH_VERSION, PublishDigestReceiptSchema } from "./declare-publisher-contracts";

export function createPublisherReceipt(input: { writer: unknown; batch: unknown }) {
  const batch = PreparedDeliveryBatchSchema.parse(input.batch);
  const writes = batch.operations.flatMap(operation => operation.kind === "delete" ? [] : [{
    path: operation.path, sha256: operation.sha256, kind: operation.kind,
  }]).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const deletions = batch.operations.flatMap(operation => operation.kind !== "delete" ? [] : [{
    path: operation.path, baseline: operation.baseline,
  }]).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const receipt = PublishDigestReceiptSchema.parse({
    version: DIGEST_PUBLISH_VERSION, writer: input.writer, base_commit: batch.base_commit, writes, deletions,
  });
  const bytes = Buffer.from(`${JSON.stringify(receipt)}\n`, "utf8");
  return { receipt, bytes, sha256: createHash("sha256").update(bytes).digest("hex") };
}
