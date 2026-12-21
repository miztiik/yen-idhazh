/** How are accepted run fragments folded into one validated digest day? */
import { z } from "zod";
import {
  DigestDaySchema, DigestItemSchema, DigestRunRefSchema, DigestVerticalRefSchema, DIGEST_DAY_VERSION,
} from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import { DigestRunFragmentSchema } from "../../../packages/common-contracts/src/schemas/digest-run-fragment.schema";
import { mergeEmbeddings } from "./pack-digest-vectors";
import type { AssembleDigestDayInput } from "./digest-day-assembly.types";
import { placeLegacyDigestItems } from "./place-legacy-digest-items";

type DigestDay = z.infer<typeof DigestDaySchema>;
type DigestItem = z.infer<typeof DigestItemSchema>;
type DigestRunFragment = z.infer<typeof DigestRunFragmentSchema>;
type FragmentVerticalPlan = NonNullable<DigestRunFragment["verticals"]>[number];

function mergeVerticalRef(
  id: string,
  planned: FragmentVerticalPlan | undefined,
  earlier: z.infer<typeof DigestVerticalRefSchema> | undefined,
): z.infer<typeof DigestVerticalRefSchema> {
  let considered: number | null;
  let tooOld: number | null;
  let belowFeedFloor: boolean | null;
  if (planned === undefined) {
    considered = earlier?.considered ?? null;
    tooOld = earlier?.too_old ?? null;
    belowFeedFloor = earlier?.below_feed_floor ?? null;
  } else if (earlier === undefined || earlier.considered === null) {
    considered = planned.considered;
    tooOld = planned.too_old;
    belowFeedFloor = planned.below_feed_floor;
  } else {
    considered = Math.max(earlier.considered, planned.considered);
    tooOld = Math.max(earlier.too_old ?? 0, planned.too_old);
    belowFeedFloor = Boolean(earlier.below_feed_floor) || planned.below_feed_floor;
  }
  return DigestVerticalRefSchema.parse({
    id,
    display_name: id,
    count: 0,
    desk_count: 0,
    considered,
    too_old: tooOld,
    below_feed_floor: belowFeedFloor,
  });
}

function mergeFragmentItems(fragments: readonly DigestRunFragment[]): {
  items: DigestItem[];
  failed: Set<string>;
  itemsPlanned: number;
  verticals: Map<string, z.infer<typeof DigestVerticalRefSchema>>;
  embeddings: ReturnType<typeof mergeEmbeddings>;
} {
  const items: DigestItem[] = [];
  const held = new Set<string>();
  const failed = new Set<string>();
  const verticals = new Map<string, z.infer<typeof DigestVerticalRefSchema>>();
  let embeddings: ReturnType<typeof mergeEmbeddings> = null;
  let itemsPlanned = 0;
  fragments.forEach((fragment, fragmentIndex) => {
    const ordinal = fragmentIndex + 1;
    for (const item of fragment.items) {
      if (held.has(item.item_id)) continue;
      held.add(item.item_id);
      items.push(DigestItemSchema.parse({ ...item, introduced_by_run: ordinal }));
    }
    embeddings = mergeEmbeddings(embeddings, fragment.embeddings);
    for (const itemId of fragment.failed_item_ids) failed.add(itemId);
    itemsPlanned = Math.max(itemsPlanned, fragment.items_planned);
    for (const vertical of fragment.verticals ?? []) {
      verticals.set(vertical.id, mergeVerticalRef(
        vertical.id,
        vertical,
        verticals.get(vertical.id),
      ));
    }
  });
  for (const itemId of held) failed.delete(itemId);
  return { items, embeddings, failed, itemsPlanned, verticals };
}

export function foldDigestFragmentsIntoDay(
  date: string,
  fragments: readonly DigestRunFragment[],
  input: AssembleDigestDayInput,
): DigestDay {
  if (fragments.length === 0) throw new Error("a day is assembled from at least one fragment");
  if (fragments.some(fragment => fragment.date !== date)) {
    throw new Error("one day at a time; a fragment belongs to another date");
  }
  const folded = mergeFragmentItems(fragments);
  const legacy = folded.items.some(item => item.section_id === undefined && item.tags === undefined);
  let closed = new Set<string>();
  if (legacy) {
    const latestLegacy = [...fragments].reverse().find(fragment => fragment.verticals !== null);
    closed = new Set((latestLegacy?.verticals ?? [])
      .filter(vertical => vertical.below_feed_floor).map(vertical => vertical.id));
  }
  const items = legacy
    ? placeLegacyDigestItems(folded.items, input.legacyPlacement, input.deskBounds, closed)
    : folded.items;
  const present = new Set<string>();
  for (const item of items) {
    if (item.vertical != null) present.add(item.vertical);
    if (item.desk) present.add(item.desk);
    if (item.secondary_desk) present.add(item.secondary_desk);
  }
  const recordedVerticals = present.size > 0 || fragments.some(fragment => fragment.verticals !== null);
  const verticalRefs = [...present].sort().map(id => {
    const count = items.filter(item => item.vertical === id).length;
    const deskCount = items.filter(item => (item.desk ?? item.vertical) === id).length;
    const previous = folded.verticals.get(id);
    return DigestVerticalRefSchema.parse({
      ...(previous ?? {
        id,
        display_name: input.verticalNames[id] ?? id,
        considered: null,
        too_old: null,
        below_feed_floor: null,
      }),
      id,
      display_name: input.verticalNames[id] ?? id,
      count,
      desk_count: deskCount,
    });
  });
  const runs = fragments.map((fragment, index) => DigestRunRefSchema.parse({
    n: index + 1,
    at: fragment.completed_at,
    completed_at: fragment.completed_at,
    run_id: fragment.run_id,
    items_added: items.filter(item => item.introduced_by_run === index + 1).length,
  }));
  return DigestDaySchema.parse({
    version: DIGEST_DAY_VERSION,
    date,
    generated_at: fragments.at(-1)!.completed_at,
    partial: folded.failed.size > 0,
    items_planned: Math.max(folded.itemsPlanned, items.length + folded.failed.size),
    items_failed: folded.failed.size,
    retention_window_months: input.retentionWindowMonths,
    runs,
    verticals: recordedVerticals ? verticalRefs : null,
    items,
    leads: input.leads ?? [],
    embeddings: folded.embeddings,
  });
}
