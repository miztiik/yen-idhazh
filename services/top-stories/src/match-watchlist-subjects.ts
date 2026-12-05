/** Which watchlist entities match a day's published titles, and which titles carry readable words? */
import type { TopStoryCandidateItem, WatchlistEntry } from "./declare-selection-contracts";

const WORD_PATTERN = /[a-z0-9]+/g;
const NON_ALNUM_UNICODE = /[^\p{L}\p{N}]+/gu;
const UNTITLED_FALLBACK = "untitled item";

export type SubjectCluster = {
  readonly entity: string;
  readonly displayName: string;
  readonly itemIds: readonly string[];
  readonly sources: ReadonlySet<string>;
};

export function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Case-fold to space-padded ASCII words so phrase matching stays whole-word. */
export function normaliseWords(text: string): string {
  const words = text.toLowerCase().match(WORD_PATTERN);
  return words === null ? " " : ` ${words.join(" ")} `;
}

export function normaliseTerms(phrases: readonly string[]): string[] {
  const result: string[] = [];
  for (const phrase of phrases) {
    const normalised = normaliseWords(phrase);
    if (normalised !== " ") result.push(normalised);
  }
  return result;
}

export function isReadableTitle(title: string): boolean {
  const reduced = title.normalize("NFKC").toLowerCase().replace(NON_ALNUM_UNICODE, " ").trim();
  return reduced.length > 0 && reduced !== UNTITLED_FALLBACK;
}

export function buildSubjectClusters(
  items: readonly TopStoryCandidateItem[],
  watchlist: readonly WatchlistEntry[],
): SubjectCluster[] {
  const compiled = watchlist.map(entry => ({
    id: entry.id,
    displayName: entry.display_name,
    terms: normaliseTerms(entry.terms),
  }));
  const members = new Map<string, { displayName: string; items: TopStoryCandidateItem[] }>();
  for (const item of items) {
    const haystack = normaliseWords(item.title);
    for (const entry of compiled) {
      if (entry.terms.some(term => haystack.includes(term))) {
        let bucket = members.get(entry.id);
        if (bucket === undefined) {
          bucket = { displayName: entry.displayName, items: [] };
          members.set(entry.id, bucket);
        }
        bucket.items.push(item);
      }
    }
  }
  return [...members.entries()]
    .sort(([left], [right]) => compareCodeUnits(left, right))
    .map(([entity, bucket]) => ({
      entity,
      displayName: bucket.displayName,
      itemIds: bucket.items.map(item => item.item_id),
      sources: new Set(bucket.items.map(item => item.source_id)),
    }));
}
