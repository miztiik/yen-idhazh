/** End the independently owned model and file its verified measurement on the Work listener. */
import { lstat } from "node:fs/promises";
import { join, relative } from "node:path";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import type { WriterIdentity } from "@idhazh/common-contracts";
import type { DigestSelectionEvidence } from "@idhazh/common-contracts/schemas/digest-stage-evidence";
import { z } from "zod";
import { recordDigestServingLaunch } from "./record-digest-serving";
import { readWorkHostReceipt } from "./read-work-receipts";

export const RuntimeOutcomeSchema = z.enum(["success", "failure", "cancelled", "skipped"]);
type RuntimeOutcome = z.infer<typeof RuntimeOutcomeSchema>;
const CAPTURE_FILE = "serving-capture.json";

export function warnWork(stage: string) {
  console.error(JSON.stringify({ event: "digest_work_evidence_unavailable", stage }));
}

export async function captureWorkModel(root: string, performanceDirectory: string, outcome: RuntimeOutcome) {
  if (outcome === "skipped") return undefined;
  const path = join(performanceDirectory, CAPTURE_FILE);
  const servingCapturePath = relative(root, path).replaceAll("\\", "/");
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error("Serving capture must be a private regular file");
    return undefined; // The model owner has already closed this slot.
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  }
  const result = Bun.spawn(["python3", "backend/utilities/model_runtime.py", "close-serving",
    "--runtime-outcome", outcome, "--measurement-slot", servingCapturePath], {
    cwd: root, stdin: "ignore", stdout: "inherit", stderr: "inherit",
  });
  if (await result.exited !== 0) throw new Error("The model owner did not close its serving observation");
  return servingCapturePath;
}

export async function closeAndRecordWorkModel(input: {
  root: string; configDirectory: string; date: string; writer: WriterIdentity; dispatchCount: number;
  plan?: DigestSelectionEvidence;
  itemsDirectory: string; performanceDirectory: string; selectedArticlesPath: string;
  modelId: string | undefined; outcome: RuntimeOutcome;
}) {
  try {
    const servingCapturePath = await captureWorkModel(input.root, input.performanceDirectory, input.outcome);
    if (!servingCapturePath) return;
    if (process.env.IDHAZH_MACHINE_API_ORIGIN === undefined) {
      warnWork("serving_machine_unavailable");
      return;
    }
    if (!input.modelId) {
      warnWork("serving_model_identity_unavailable");
      return;
    }
    let hostReceipt;
    try {
      const catalog = parseLedgerCatalog(await Bun.file(join(input.configDirectory, "ledgers.json")).json());
      hostReceipt = (await readWorkHostReceipt(input, catalog)).receipt;
    } catch { warnWork("serving_opening_refused"); }
    await recordDigestServingLaunch({
      root: input.root, selectedArticlesPath: input.selectedArticlesPath, itemsDirectory: input.itemsDirectory,
      performanceDirectory: input.performanceDirectory, servingCapturePath, expectedModelId: input.modelId,
      dispatchCount: input.dispatchCount, shard: input.writer.shard, writer: input.writer,
      ...(input.plan === undefined ? {} : { plan: input.plan }),
      ...(hostReceipt === undefined ? {} : { hostReceipt }),
    });
  } catch { warnWork("serving_capture_or_record_refused"); }
}
