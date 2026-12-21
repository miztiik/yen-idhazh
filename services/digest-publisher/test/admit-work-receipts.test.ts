/** Does admission accept a shard's receipts only when paths, writer and day are recomputed and every byte is named? */
import { expect, test } from "bun:test";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { admitWorkReceipts } from "../src/admit-work-receipts";
import { workShardWriter } from "../src/derive-work-receipt-scopes";
import { healthFileId, healthRows, sealedShard, WORK_DAY, WORK_RUN } from "./sealed-work-receipts";
import type { SealedParts } from "./sealed-work-receipts";

const catalog = parseLedgerCatalog(await Bun.file(new URL("../../../config/ledgers.json", import.meta.url)).json());
const revision = "a".repeat(40);
const writerFor = (shard: number) => workShardWriter({ ...WORK_RUN, revision, shard });
const limits = { maxExpandedBytes: 8192, maxFileBytes: 2048, maxMembers: 16 };
const admit = (archives: [number, Uint8Array][]) => admitWorkReceipts({
  archives: new Map(archives), catalog, date: WORK_DAY, writerFor, limits, signal: new AbortController().signal,
});

test("a shard's receipts are admitted at paths recomputed from config, the day and the shard", async () => {
  const result = await admit([[3, await sealedShard({ shard: 3, revision })]]);
  expect(result.refused).toEqual([]);
  expect(result.shards.map(shard => shard.shard)).toEqual([3]);
  const [admitted] = result.shards;
  expect(admitted!.files.map(file => file.path)).toEqual([
    `state/raw/item-health/2026/12/21/${healthFileId(3)}.parquet`,
    "state/traces/2026/12/21/2026-12-21-123-1-work-03.jsonl",
  ]);
  expect(new TextDecoder().decode(admitted!.files[0]!.bytes)).toBe(healthRows(3));
});

const refusals: [string, (parts: SealedParts) => void][] = [
  ["a changed byte", ({ members }) => { members[`${healthFileId(3)}.parquet`] = "tampered"; }],
  ["an unnamed extra member", ({ members }) => { members["extra.parquet"] = "extra"; }],
  ["another shard's writer", ({ manifest }) => { manifest.writer = writerFor(4); }],
  ["another day", ({ manifest }) => { manifest.date = "2026-12-20"; }],
  ["a scope no Work shard owns", ({ manifest }) => { manifest.files[0]!.scope = "feed-health"; }],
];

test.each(refusals)("%s refuses its own shard and leaves its sibling admitted", async (_name, change) => {
  const result = await admit([
    [3, await sealedShard({ shard: 3, revision, change })],
    [5, await sealedShard({ shard: 5, revision })],
  ]);
  expect(result.refused).toEqual([3]);
  expect(result.shards.map(shard => shard.shard)).toEqual([5]);
});
