/** How is a validated run fragment prepared from its admitted worker results? */
import {
  DigestEmbeddingsSchema, DigestItemSchema,
} from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import {
  DigestRunFragmentSchema, DIGEST_RUN_FRAGMENT_VERSION,
} from "../../../packages/common-contracts/src/schemas/digest-run-fragment.schema";
import type { DigestEmbeddings } from "./pack-digest-vectors";
import type { AssembleDigestDayInput } from "./digest-day-assembly.types";
import { projectWorkerItemToDigestItem } from "./project-worker-item-to-digest-item";
import type { ReadDigestWorkerItemsResult } from "./read-digest-worker-items";

type DigestItem = ReturnType<typeof DigestItemSchema.parse>;
type DigestRunFragment = ReturnType<typeof DigestRunFragmentSchema.parse>;

function sortedObject(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedObject);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
      .map(([key, child]) => [key, sortedObject(child)]),
  );
}

const SEALED_FRAGMENT_ITEM_FIELDS = new Set(["band", "band_reason", "source_kind"]);

function omitSealedFields(item: DigestItem): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(item).filter(([key]) => !SEALED_FRAGMENT_ITEM_FIELDS.has(key)),
  );
}

function canonicalValue(value: unknown): string {
  return JSON.stringify(sortedObject(value));
}

function filterEmbeddings(
  embeddings: DigestEmbeddings | null,
  itemIds: ReadonlySet<string>,
): DigestEmbeddings | null {
  if (embeddings === null) return null;
  return DigestEmbeddingsSchema.parse({
    ...embeddings,
    vectors: Object.fromEntries(Object.entries(embeddings.vectors).filter(([id]) => itemIds.has(id))),
  });
}

export interface PreparedDigestRunItems {
  items: DigestItem[];
  failedItemIds: string[];
  retained: DigestRunFragment | null;
}

export function prepareDigestRunItems(
  workers: ReadDigestWorkerItemsResult,
  admittedItemIds: ReadonlySet<string>,
  input: AssembleDigestDayInput,
): PreparedDigestRunItems {
  const built = workers.items.map(item => projectWorkerItemToDigestItem(item, input))
    .filter((item): item is DigestItem => item !== null);
  const retained = input.retainedFragment == null
    ? null
    : DigestRunFragmentSchema.parse(input.retainedFragment);
  let allItems = built;
  let failedItemIds = [...workers.failedItemIds];
  if (retained !== null) {
    const original = retained.items;
    if (retained.date !== workers.selection.date || retained.run_id !== workers.selection.run_id
      || retained.items_planned !== workers.selection.articles.length || retained.verticals !== null
      || canonicalValue(retained.failed_item_ids) !== canonicalValue(failedItemIds)
      || canonicalValue(original.map(omitSealedFields)) !== canonicalValue(built.map(omitSealedFields))) {
      throw new Error("retained source fragment does not match the saved completed worker output");
    }
    const retainedById = new Map(original.map(item => [item.item_id, item]));
    allItems = built.map(item => DigestItemSchema.parse({
      ...item,
      band: retainedById.get(item.item_id)!.band,
      band_reason: retainedById.get(item.item_id)!.band_reason,
      ...(retainedById.get(item.item_id)!.source_kind === undefined
        ? {} : { source_kind: retainedById.get(item.item_id)!.source_kind }),
    }));
    failedItemIds = retained.failed_item_ids;
  }
  const items = allItems.filter(item => admittedItemIds.has(item.item_id));
  const admittedFailedItemIds = failedItemIds.filter(itemId => admittedItemIds.has(itemId));
  return {
    items,
    failedItemIds: admittedFailedItemIds,
    retained,
  };
}

export function createDigestRunFragment(
  workers: ReadDigestWorkerItemsResult,
  prepared: PreparedDigestRunItems,
  input: AssembleDigestDayInput,
  completedAt: string,
): DigestRunFragment {
  let embeddings = input.embeddings === undefined
    ? prepared.retained?.embeddings ?? null
    : input.embeddings === null ? null : DigestEmbeddingsSchema.parse(input.embeddings);
  embeddings = filterEmbeddings(embeddings, new Set(prepared.items.map(item => item.item_id)));
  const fragment = DigestRunFragmentSchema.parse({
    version: DIGEST_RUN_FRAGMENT_VERSION,
    date: workers.selection.date,
    run_id: workers.selection.run_id,
    completed_at: prepared.retained?.completed_at ?? completedAt,
    items: prepared.items.map(item => ({ ...item, introduced_by_run: 1 })),
    verticals: null,
    items_planned: workers.selection.articles.length,
    failed_item_ids: prepared.failedItemIds,
    embeddings,
  });
  return fragment;
}
