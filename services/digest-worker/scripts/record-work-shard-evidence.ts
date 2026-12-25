/** What sealed evidence does one finished Work shard hand to Assembly? */
import { join } from "node:path";
import type { WriterIdentity } from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { recordEventLine } from "@idhazh/common-contracts/write-event-line";
import type { WorkDeliveryReceipt, WorkWriteScope } from "../../digest-publisher/src/verify-work-receipts";
import { stageWorkReceiptsArchive } from "../src/stage-work-receipts-archive";
import { readWorkDeliveryEvidence } from "./read-work-receipts";
import { recordDigestShardLaunch } from "./record-digest-shard";

export const SEALED_RECEIPTS_DIRECTORY = "sealed-receipts";

/** Records the shard, verifies the files it produced and stages them for upload; a refused Record still seals what verified. */
export async function recordWorkShardEvidence(input: {
  layout: { scratch: string; configDirectory: string; performanceDirectory: string; stateRoot: string };
  date: string;
  writer: WriterIdentity;
  assignedItemIds: ReadonlySet<string>;
  record: unknown;
  warn: (stage: string) => void;
}): Promise<{ scopes: WorkWriteScope[]; receipts: WorkDeliveryReceipt[]; recordError: { cause: unknown } | undefined }> {
  let recordFiles: Awaited<ReturnType<typeof recordDigestShardLaunch>>["completed_files"] = [];
  let recordError: { cause: unknown } | undefined;
  try {
    const recorded = await recordDigestShardLaunch(input.record);
    recordFiles = recorded.completed_files;
    process.stdout.write(`${recordEventLine({ event: "digest_shard_recorded", status: recorded.status,
      items_planned: recorded.items_planned, items_recorded: recorded.items_recorded,
      eval_rows_recorded: recorded.eval_rows_recorded })}\n`);
  } catch (error) {
    input.warn("sealed_record_refused");
    recordError = { cause: error };
  }
  const { layout } = input;
  const { scopes, receipts } = await readWorkDeliveryEvidence({
    ...layout, date: input.date, writer: input.writer, recordFiles, warn: input.warn,
    assignedItemIds: input.assignedItemIds,
  });
  if (receipts.length > 0) {
    await stageWorkReceiptsArchive({
      catalog: parseLedgerCatalog(await Bun.file(join(layout.configDirectory, "ledgers.json")).json()),
      date: input.date, writer: input.writer,
      roots: { state: layout.stateRoot, performance: layout.performanceDirectory },
      directory: join(layout.scratch, SEALED_RECEIPTS_DIRECTORY), receipts,
    });
  }
  return { scopes, receipts, recordError };
}
