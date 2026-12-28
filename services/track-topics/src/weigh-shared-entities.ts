/** How much of their naming do two sides share, rarer names counting more? */
import { holdsName } from "./compare-written-names";
import { sameName, type Name } from "./count-shared-names";

/** A name's weight: ln(1 + holders / holders that use it), so a name few use weighs most. */
export type NameRarity = (name: Name) => number;

export type SharedNames = {
  /** The left names the right side also holds, as first written. */
  shared: string[];
  /** Shared weight over the weight of both sides together; 0 when they share nothing. */
  overlap: number;
  /** The share of the left side's weight that the right side holds. */
  covered: number;
};

/** Every run of consecutive words a phrase holds as a name, so "donald trump" is found by "trump". */
function partsOf(phrase: string): string[] {
  const words = phrase.split(" ");
  return words.flatMap((_, from) => words.slice(from).map((_, length) => words.slice(from, from + length + 1).join(" ")))
    .filter(part => holdsName(part, phrase));
}

function add(index: Map<string, Set<number>>, phrase: string, holder: number): void {
  const held = index.get(phrase);
  if (held === undefined) index.set(phrase, new Set([holder]));
  else held.add(holder);
}

/** Each holder lists its names as first written, such as one story cluster's names. */
export function weighNameRarity(holders: Iterable<readonly string[]>): NameRarity {
  const written = new Map<string, Set<number>>();
  const within = new Map<string, Set<number>>();
  let total = 0;
  for (const names of holders) {
    const holder = total++;
    for (const name of names) {
      add(written, name, holder);
      for (const part of partsOf(name)) add(within, part, holder);
    }
  }
  return name => {
    const users = new Set<number>();
    // The two ways `sameName` matches: a holder's name contains a variant, or a variant contains it.
    for (const variant of name) {
      for (const holder of within.get(variant) ?? []) users.add(holder);
      for (const part of partsOf(variant)) for (const holder of written.get(part) ?? []) users.add(holder);
    }
    return Math.log(1 + Math.max(1, total) / Math.max(1, users.size));
  };
}

/** Rarity over story clusters, each holding the names of its stories. */
export function weighClusterNameRarity(stories: Iterable<{ cluster_id: string; names: readonly Name[] }>): NameRarity {
  const clusters = new Map<string, Set<string>>();
  for (const { cluster_id, names } of stories) {
    const held = clusters.get(cluster_id) ?? new Set<string>();
    for (const name of names) held.add(name[0]!);
    clusters.set(cluster_id, held);
  }
  return weighNameRarity([...clusters.values()].map(names => [...names]));
}

export function weighSharedEntities(left: readonly Name[], right: readonly Name[], rarity: NameRarity): SharedNames {
  const weigh = (names: readonly Name[]) => names.reduce((sum, name) => sum + rarity(name), 0);
  const heldBy = (from: readonly Name[], to: readonly Name[]) =>
    from.filter(name => to.some(other => sameName(name, other)));
  const matched = heldBy(left, right);
  const leftWeight = weigh(left);
  const matchedWeight = weigh(matched);
  // A name matching several on the other side counts once, so the smaller side's matches set the shared weight.
  const shared = Math.min(matchedWeight, weigh(heldBy(right, left)));
  const union = leftWeight + weigh(right) - shared;
  return {
    shared: matched.map(name => name[0]!),
    overlap: union > 0 ? Math.min(1, shared / union) : 0,
    covered: leftWeight > 0 ? Math.min(1, matchedWeight / leftWeight) : 0,
  };
}
