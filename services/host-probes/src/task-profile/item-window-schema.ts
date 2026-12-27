/** Which transient cells can the digest file on an existing item-health row? */
import { z } from "zod";
import { OperationMetadataSchema } from "@idhazh/common-contracts/schemas/operation-metadata";
import { MAX_TIMER_DELAY_MS } from "../config";

export const ITEM_WINDOW_VERSION = "2026-12-27";
export const ItemPollMsSchema = z.int().nonnegative().max(MAX_TIMER_DELAY_MS);
export const ItemHeartbeatSecondsSchema = z.int().nonnegative().max(Math.floor(MAX_TIMER_DELAY_MS / 1000));

const memory = (field: string) => z.int().nonnegative().nullable().describe(`${field}, in bytes.`);

export const ItemHostCellsSchema = z.strictObject({
  os_swap_free_bytes: memory("Closing free swap"),
  os_swap_total_bytes: memory("Closing total swap"),
}).meta({
  version: ITEM_WINDOW_VERSION,
  readCompatibility: "current_only; file these cells on the ItemHealthRow, not as a separate ledger row",
  changelog: [
    { version: ITEM_WINDOW_VERSION, change: "Keep only the swap cells the item-health row records." },
    { version: "2026-11-26", change: "Project the item window without raw samples or process identity." },
  ],
});

export const ItemWindowMetadataSchema = OperationMetadataSchema.safeExtend({
  version: z.literal(ITEM_WINDOW_VERSION),
  cells: ItemHostCellsSchema,
});
