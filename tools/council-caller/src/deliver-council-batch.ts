/** Map one verified delivery result to the Council's existing landing and exit vocabulary. */
import { createRootContext } from "@idhazh/common-contracts";
import { deliverDataOverHttp, VerifiedDataDeliveryFailure } from "@idhazh/data-delivery-api";
import { COUNCIL_DIRECTORY } from "@idhazh/serve-pipeline-apis/council-files";
import type { sealCouncilBatch } from "./seal-council-delivery";
import type { CouncilLocalExit } from "./write-council-events";

type Batch = Awaited<ReturnType<typeof sealCouncilBatch>>;
type Landing = "landed" | "already-on-main" | "no-changes" | "stale" | "lost" | "integrity-refused" | "refused"
  | "preparation-failure" | "unconfirmed";
export type CouncilLanding = {
  landing: Landing;
  code: CouncilLocalExit;
  pushes?: number;
};
const landings = {
  DATA_DELIVERY_INTEGRITY_REFUSED: "integrity-refused",
  DATA_DELIVERY_STALE: "stale",
  DATA_DELIVERY_LOST: "lost",
  DATA_DELIVERY_PUSH_REFUSED: "refused",
} as const;

export async function deliverCouncilBatch(input: {
  root: string; batch: Batch; permittedPaths: readonly string[]; dates: readonly string[]; failed: boolean; signal: AbortSignal;
}): Promise<CouncilLanding> {
  const { root, batch, dates, permittedPaths, failed, signal } = input;
  const { files, identity } = batch;
  if (files.length === 0) return { landing: "no-changes", code: failed ? 1 : 0, pushes: 0 };
  signal.throwIfAborted();
  try {
    const result = await deliverDataOverHttp({
      root, directory: `${COUNCIL_DIRECTORY}/outgoing/collector/delivery`, sourceRoot: batch.sourceRoot,
      permittedPaths, files: files.map(({ source_path, target_path }) => ({ source_path, target_path })),
      message: `council: ${dates.join(" ")}`,
      run: { run_id: identity.run_id.slice(11), attempt: identity.attempt,
        started_at: new Date().toISOString(), context: createRootContext() },
      verifiedBatch: { base_commit: identity.git_sha, files },
      signal,
    });
    if (result.status === "no-changes") return { landing: "unconfirmed", code: 1 };
    return {
      landing: result.status, code: failed || result.pushes === undefined ? 1 : 0,
      ...(result.pushes === undefined ? {} : { pushes: result.pushes }),
    };
  } catch (error) {
    if (!(error instanceof VerifiedDataDeliveryFailure)) return { landing: "unconfirmed", code: 1 };
    return {
      landing: landings[error.code], code: error.code === "DATA_DELIVERY_PUSH_REFUSED" && error.pushes !== undefined ? 3 : 1,
      ...(error.pushes === undefined ? {} : { pushes: error.pushes }),
    };
  }
}
