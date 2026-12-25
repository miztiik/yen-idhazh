/** How do completed state-file byte counts enter a named publication inventory? */
import { PublicationEntryInputSchema } from "../../../packages/common-contracts/src/schemas/publication-input.schema";
import { serializeInventory, validateInventory } from "../../../backend/digest-publication/src/record-digest-inventory";

/** Rebuilds the native inventory from a fetched base and exact state-file byte counts. */
export function upsertPublicationStateEntries(
  inventoryText: string,
  stateByteCounts: Readonly<Record<string, number>>,
): Buffer {
  const inventory = validateInventory(JSON.parse(inventoryText));
  const entries = new Map(
    (inventory.entries ?? []).map(entry => [`${entry.root}\0${entry.path}`, entry] as const),
  );
  for (const [path, bytes] of Object.entries(stateByteCounts)) {
    const entry = PublicationEntryInputSchema.parse({ root: "state", path, bytes, items: 0 });
    if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error(`Invalid state byte count for ${path}`);
    entries.set(`state\0${entry.path}`, entry);
  }
  const updated = validateInventory({
    ...inventory,
    entries: [...entries.values()].sort((left, right) =>
      left.root < right.root ? -1 : left.root > right.root ? 1 : left.path < right.path ? -1 : left.path > right.path ? 1 : 0),
  });
  return Buffer.from(serializeInventory(updated));
}
