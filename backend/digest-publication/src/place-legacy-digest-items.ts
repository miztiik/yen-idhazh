/** How are historical vertical-plan items placed into desks and story order? */
import { DigestItemSchema } from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import type { LegacyDeskBound, LegacyPlacementSettings } from "./digest-day-assembly.types";

type DigestItem = ReturnType<typeof DigestItemSchema.parse>;

function validatePlacement(settings: LegacyPlacementSettings): void {
  if (!Number.isInteger(settings.head_items) || settings.head_items < 0
    || !Number.isInteger(settings.max_desk_in_head) || settings.max_desk_in_head < 1
    || !Number.isInteger(settings.head_no_repeat) || settings.head_no_repeat < 0
    || settings.head_no_repeat > settings.head_items) {
    throw new Error("legacy placement settings are invalid");
  }
}

function isLegacy(item: DigestItem): boolean {
  return item.section_id === undefined && item.tags === undefined;
}

function legacyDesk(item: DigestItem): string {
  if (item.vertical === undefined || item.vertical === null) {
    throw new Error("legacy digest item has no vertical");
  }
  return item.desk ?? item.vertical;
}

function secondDesk(item: DigestItem, filedAs: string, closed: ReadonlySet<string>): string | null {
  const other = item.secondary_desk ?? item.vertical;
  return other === undefined || other === null || other === filedAs || closed.has(other) ? null : other;
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function streamOrder(items: readonly DigestItem[]): DigestItem[] {
  return [...items]
    .sort((left, right) => compareText(left.item_id, right.item_id))
    .sort((left, right) => compareText(right.published_at ?? "", left.published_at ?? ""))
    .sort((left, right) => {
      if (left.rank_score === null && right.rank_score !== null) return 1;
      if (left.rank_score !== null && right.rank_score === null) return -1;
      return (right.rank_score ?? 0) - (left.rank_score ?? 0);
    });
}

function placeLegacyItems(
  items: readonly DigestItem[],
  settings: LegacyPlacementSettings,
  bounds: Readonly<Record<string, LegacyDeskBound>>,
  closed: ReadonlySet<string>,
): DigestItem[] {
  validatePlacement(settings);
  const ordered = streamOrder(items);
  const filed = new Map(ordered.map(item => [item.item_id, legacyDesk(item)]));
  const counts = new Map<string, number>();
  for (const desk of filed.values()) counts.set(desk, (counts.get(desk) ?? 0) + 1);
  const daySize = ordered.length;
  const deskIds = new Set([...filed.values(), ...Object.keys(bounds)]);
  const allowance = new Map<string, number>();
  for (const desk of deskIds) {
    const bound = bounds[desk];
    allowance.set(desk, bound === undefined ? daySize : Math.max(bound.floor, Math.floor(bound.ceiling * daySize)));
  }
  const move = (item: DigestItem, home: string, other: string) => {
    filed.set(item.item_id, other);
    counts.set(home, (counts.get(home) ?? 0) - 1);
    counts.set(other, (counts.get(other) ?? 0) + 1);
  };
  for (const item of [...ordered].reverse()) {
    const home = filed.get(item.item_id)!;
    if ((counts.get(home) ?? 0) <= (allowance.get(home) ?? daySize)) continue;
    const other = secondDesk(item, home, closed);
    if (other === null || (counts.get(other) ?? 0) >= (allowance.get(other) ?? daySize)) continue;
    move(item, home, other);
  }
  for (const desk of Object.keys(bounds).sort()) {
    const want = bounds[desk]!.floor - (counts.get(desk) ?? 0);
    if (want <= 0) continue;
    const spare = new Map(counts);
    const taken: Array<{ item: DigestItem; home: string }> = [];
    for (const item of [...ordered].reverse()) {
      if (taken.length === want) break;
      const home = filed.get(item.item_id)!;
      if (secondDesk(item, home, closed) !== desk) continue;
      if ((spare.get(home) ?? 0) - 1 < (bounds[home]?.floor ?? 0)) continue;
      spare.set(home, (spare.get(home) ?? 0) - 1);
      taken.push({ item, home });
    }
    if (taken.length < want) continue;
    for (const { item, home } of taken) move(item, home, desk);
  }
  const refilled = ordered.map(item => {
    const home = legacyDesk(item);
    const now = filed.get(item.item_id)!;
    return now === home ? item : DigestItemSchema.parse({ ...item, desk: now, secondary_desk: home });
  });
  const placed: DigestItem[] = [];
  const deskHeadCounts = new Map<string, number>();
  const feedsInNoRepeat = new Set<string>();
  const runOrdinals = [...new Set(refilled.map(item => item.introduced_by_run))].sort((a, b) => a - b);
  for (const ordinal of runOrdinals) {
    const block = refilled.filter(item => item.introduced_by_run === ordinal);
    const head: DigestItem[] = [];
    const held: DigestItem[] = [];
    for (const item of block) {
      if (placed.length + head.length >= settings.head_items) break;
      const desk = legacyDesk(item);
      if ((deskHeadCounts.get(desk) ?? 0) >= settings.max_desk_in_head) {
        held.push(item);
        continue;
      }
      if (placed.length + head.length < settings.head_no_repeat && feedsInNoRepeat.has(item.source_id)) {
        held.push(item);
        continue;
      }
      head.push(item);
      deskHeadCounts.set(desk, (deskHeadCounts.get(desk) ?? 0) + 1);
      if (placed.length + head.length <= settings.head_no_repeat) feedsInNoRepeat.add(item.source_id);
    }
    while (placed.length + head.length < settings.head_items && held.length > 0) {
      head.push(held.shift()!);
    }
    const headIds = new Set(head.map(item => item.item_id));
    placed.push(...head, ...block.filter(item => !headIds.has(item.item_id)));
  }
  return placed;
}

export function placeLegacyDigestItems(
  items: readonly DigestItem[],
  settings: LegacyPlacementSettings,
  bounds: Readonly<Record<string, LegacyDeskBound>>,
  closed: ReadonlySet<string>,
): DigestItem[] {
  const legacyItems = items.filter(isLegacy);
  if (legacyItems.length === 0) return [...items];
  const placed = placeLegacyItems(legacyItems, settings, bounds, closed);
  const replacements = new Map(placed.map(item => [item.item_id, item]));
  return items.map(item => isLegacy(item) ? replacements.get(item.item_id)! : item);
}
