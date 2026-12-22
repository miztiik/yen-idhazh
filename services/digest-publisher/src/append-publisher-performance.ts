/** Deliver one verified raw evidence batch without reopening content publication. */
import type { VerifiedDeliveryBatch } from "@idhazh/data-delivery";
import { deliverDataOverHttp } from "@idhazh/data-delivery-api/client";
import type { ServerRun } from "@idhazh/serve-pipeline-apis/evidence";
import { publisherPerformancePrefix } from "./retain-publisher-performance";

export async function appendPublisherPerformance(input: {
  root: string;
  directory: string;
  evidenceRoot: string;
  date: string;
  revision: string;
  run: ServerRun;
  signal: AbortSignal;
  allowWrites: boolean;
  captureOpening?: false;
  files: VerifiedDeliveryBatch["files"];
}) {
  if (!input.allowWrites || input.signal.aborted || input.files.length === 0) return;
  const { root, directory, evidenceRoot, date, revision, run, signal } = input;
  const files = input.files.map(({ source_path, target_path, sha256 }) => ({ source_path, target_path, sha256 }));
  await deliverDataOverHttp({
    root, directory, sourceRoot: evidenceRoot, run, signal,
    permittedPaths: input.captureOpening === false ? [publisherPerformancePrefix("task-performance", date)]
      : [publisherPerformancePrefix("host-fingerprint", date), publisherPerformancePrefix("task-performance", date)],
    verifiedBatch: { base_commit: revision, files },
    files: files.map(({ source_path, target_path }) => ({ source_path, target_path })),
    message: `digest: retain publisher task performance ${date}`,
  });
}
