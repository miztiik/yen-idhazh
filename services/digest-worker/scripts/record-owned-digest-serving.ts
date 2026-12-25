/** File the owned model's counters in the Work listener after confirmed shutdown. */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { SERVING_SERIES, type WriterIdentity } from "@idhazh/common-contracts";
import type { DigestSelectionEvidence } from "@idhazh/common-contracts/schemas/digest-stage-evidence";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import type { runAdmittedServing } from "@idhazh/llama-serving/admitted-task";
import { recordDigestServingLaunch } from "./record-digest-serving";
import { readWorkHostReceipt } from "./read-work-receipts";

type Reading = Awaited<ReturnType<typeof runAdmittedServing>>["serving"];

export function warnWork(stage: string) {
  writeEventLine({ event: "digest_work_evidence_unavailable", stage });
}

export async function recordOwnedDigestServing(input: {
  root: string; configDirectory: string; date: string; writer: WriterIdentity; dispatchCount: number;
  plan?: DigestSelectionEvidence;
  itemsDirectory: string; performanceDirectory: string; selectedArticlesPath: string;
  modelId: string; outcome: "success" | "error" | "cancelled"; serving: Reading;
}) {
  if (input.serving === null) return;
  const { counters, startedAt, finishedAt } = input.serving;
  try {
    const observed = Object.entries(counters).flatMap(([name, value]) => value === null ? [] : [`${name} ${value}\n`]);
    await writeFile(join(input.root, "llama-metrics.prom"), observed.join(""), { flag: "wx", mode: 0o600 });
  } catch { warnWork("serving_counters_retention_failed"); }
  if (process.env.IDHAZH_MACHINE_API_ORIGIN === undefined) {
    warnWork("serving_machine_unavailable");
    return;
  }
  try {
    let hostReceipt;
    try {
      const catalog = parseLedgerCatalog(await Bun.file(join(input.configDirectory, "ledgers.json")).json());
      hostReceipt = (await readWorkHostReceipt(input, catalog)).receipt;
    } catch { warnWork("serving_opening_refused"); }
    await recordDigestServingLaunch({
      root: input.root, selectedArticlesPath: input.selectedArticlesPath, itemsDirectory: input.itemsDirectory,
      performanceDirectory: input.performanceDirectory, expectedModelId: input.modelId,
      dispatchCount: input.dispatchCount, shard: input.writer.shard, writer: input.writer,
      ...(input.plan === undefined ? {} : { plan: input.plan }),
      ...(hostReceipt === undefined ? {} : { hostReceipt }),
    }, {
      subjectId: input.modelId, outcome: input.outcome, startedAt, finishedAt,
      modelLoadMs: null,
      promptTokens: counters[SERVING_SERIES.promptTokens], promptSeconds: counters[SERVING_SERIES.promptSeconds],
      generationTokens: counters[SERVING_SERIES.generationTokens], generationSeconds: counters[SERVING_SERIES.generationSeconds],
      contextPeakTokens: counters[SERVING_SERIES.contextPeak],
    });
  } catch { warnWork("serving_record_refused"); }
}
