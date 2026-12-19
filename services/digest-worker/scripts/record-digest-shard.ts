/** Record the sealed evidence of one selected digest shard after Work exits. */
import { parseArgs } from "node:util";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { readDigestSelection } from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { verifyDigestRecordFiles } from "../src/prepare-digest-record-delivery";
import { recordDigestShard } from "../src/record-digest-shard";
import { DigestRecordLaunchSchema } from "./declare-digest-shard-launch";

export async function recordDigestShardCommand(path: string) {
  return recordDigestShardLaunch(JSON.parse(await readFile(path, "utf8")) as unknown);
}

export async function recordDigestShardLaunch(value: unknown) {
  const launch = DigestRecordLaunchSchema.parse(value);
  const result = await recordDigestShard(launch);
  const receipts = [...result.item_health_files, ...result.eval_files, ...result.visual_attempt_files];
  if (receipts.length === 0) return { ...result, completed_files: [] };
  const [selected, rawCatalog] = await Promise.all([
    readFile(launch.selectedArticlesPath, "utf8"),
    readFile(join(launch.configDirectory, "ledgers.json"), "utf8"),
  ]);
  const selection = readDigestSelection(JSON.parse(selected) as unknown, launch.dispatchCount);
  const verified = await verifyDigestRecordFiles({
    stateRoot: launch.stateRoot,
    catalog: parseLedgerCatalog(JSON.parse(rawCatalog) as unknown),
    writer: launch.writer,
    date: selection.date,
    shard: launch.shard,
    receipts,
  });
  return { ...result, completed_files: verified.completedFiles };
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { launch: { type: "string" } }, strict: true });
  if (!values.launch) throw new Error("--launch is required");
  console.log(JSON.stringify(await recordDigestShardCommand(values.launch)));
}
