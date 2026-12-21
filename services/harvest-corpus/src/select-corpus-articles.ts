/** Pick a range of lengths without letting one publisher dominate a harvest. */
import type { CorpusRow } from "./declare-corpus-contracts";
import type { CorpusSelectionSettings } from "./load-corpus-settings";

export type CorpusCandidate = { row: CorpusRow; sourceId: string; wordCount: number };
type LengthBand = CorpusSelectionSettings["length_order"][number];
type KnownCandidate = CorpusCandidate & { publisher: string };

export function compareCorpusCaptures(left: CorpusRow, right: CorpusRow): number {
  return Date.parse(left.captured_at) - Date.parse(right.captured_at) || left.url_key.localeCompare(right.url_key);
}

function median(lengths: number[]): number {
  lengths.sort((a, b) => a - b);
  const middle = Math.floor(lengths.length / 2);
  return lengths.length % 2 === 0 ? (lengths[middle - 1]! + lengths[middle]!) / 2 : lengths[middle]!;
}

export function selectCorpusArticles(input: {
  candidates: CorpusCandidate[];
  publishersByFeed: ReadonlyMap<string, string | null>;
  policy: CorpusSelectionSettings;
  limit: number;
}): CorpusRow[] {
  const { candidates, publishersByFeed, policy, limit } = input;
  const known: KnownCandidate[] = [];
  const lengthsByPublisher = new Map<string, number[]>();
  for (const candidate of candidates) {
    const publisher = publishersByFeed.get(candidate.sourceId);
    if (publisher == null || candidate.wordCount === 0) continue;
    known.push({ ...candidate, publisher });
    const lengths = lengthsByPublisher.get(publisher);
    if (lengths === undefined) lengthsByPublisher.set(publisher, [candidate.wordCount]);
    else lengths.push(candidate.wordCount);
  }
  if (known.length === 0) return [];

  const center = median([...lengthsByPublisher.values()].map(median));
  const spread = center * policy.length_spread_percent / 100;
  const bands: Record<LengthBand, KnownCandidate[]> = { short: [], medium: [], long: [] };
  // Keep the earliest capture at the end so a turn can consume it with pop.
  known.sort((a, b) => compareCorpusCaptures(b.row, a.row));
  for (const candidate of known) {
    const distance = Math.abs(candidate.wordCount - center);
    if (distance > spread) continue;
    const band = distance <= spread / 2 ? "medium" : candidate.wordCount < center ? "short" : "long";
    bands[band].push(candidate);
  }

  const rows: CorpusRow[] = [];
  const pickedByPublisher = new Map<string, number>();
  while (rows.length < limit) {
    const before = rows.length;
    for (const band of policy.length_order) {
      let candidate = bands[band].pop();
      while (candidate !== undefined && (pickedByPublisher.get(candidate.publisher) ?? 0) >= policy.max_per_publisher) {
        candidate = bands[band].pop();
      }
      if (candidate === undefined) continue;
      rows.push(candidate.row);
      pickedByPublisher.set(candidate.publisher, (pickedByPublisher.get(candidate.publisher) ?? 0) + 1);
      if (rows.length === limit) break;
    }
    if (rows.length === before) break;
  }
  // Selection turns decide membership, not the order used for later removals.
  return rows.sort(compareCorpusCaptures);
}
