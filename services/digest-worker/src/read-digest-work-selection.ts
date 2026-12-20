/** Which original plan bytes may this Work or Record launch consume? */
import { lstat, readFile } from "node:fs/promises";
import { createRootContext, readDigestSelection, type DigestSelectedArticlesArtifact, type WriterIdentity } from "@idhazh/common-contracts";
import { readSealedDigestSelection } from "@idhazh/common-contracts/read-sealed-digest-selection";
import type { DigestSelectionEvidence } from "@idhazh/common-contracts/schemas/digest-stage-evidence";

export function digestWorkTraceContext(plan?: DigestSelectionEvidence) {
  return createRootContext(plan === undefined ? undefined : {
    links: [{ traceId: plan.trace.traceId, spanId: plan.trace.spanId }],
  });
}

export function requireDigestWorkWriter(
  selection: DigestSelectedArticlesArtifact, writer: WriterIdentity, plan?: DigestSelectionEvidence,
): asserts writer is WriterIdentity & { pipeline_name: "digest"; task_name: "work"; job: "work" } {
  const valid = plan === undefined
    ? writer.run_id === selection.run_id && writer.attempt === selection.attempt
    : selection.run_id === plan.writer.run_id && selection.attempt === plan.writer.attempt
      && selection.producer_sha === plan.writer.git_sha && selection.date === plan.date
      && writer.run_id !== selection.run_id && writer.run_id.startsWith(`${selection.date}-`);
  if (!valid || writer.pipeline_name !== "digest" || writer.task_name !== "work" || writer.job !== "work") {
    throw new Error("Writer execution differs from the selected digest attempt");
  }
}

export function decodeDigestWorkSelection(bytes: Uint8Array, input: {
  dispatchCount: number; writer: WriterIdentity; plan?: DigestSelectionEvidence;
}) {
  const { plan, writer, dispatchCount } = input;
  if (plan !== undefined && plan.dispatch_count !== dispatchCount) {
    throw new Error("Work dispatch count differs from the Plan seal");
  }
  const selection = plan === undefined
    ? readDigestSelection(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)), dispatchCount)
    : readSealedDigestSelection(bytes, plan).selection;
  requireDigestWorkWriter(selection, writer, plan);
  return selection;
}

export async function readDigestWorkSelection(input: Parameters<typeof decodeDigestWorkSelection>[1] & {
  selectedArticlesPath: string; signal?: AbortSignal;
}) {
  const info = await lstat(input.selectedArticlesPath);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error("Work selection is not a plain file");
  return decodeDigestWorkSelection(await readFile(input.selectedArticlesPath, { signal: input.signal }), input);
}
