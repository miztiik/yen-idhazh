/** Which pairs of events are worth comparing for a merge: events sharing rare names, or with linked clusters? */
import type { Name } from "./count-shared-names";

export function listMergeCandidates(input: {
  /** Each event's names as its stories write them. */
  names: ReadonlyMap<string, readonly Name[]>;
  /** Event pairs whose story clusters a follows or related edge links. */
  related: readonly (readonly [string, string])[];
  /** Only pairs holding one of these events are listed. */
  checked: ReadonlySet<string>;
  /** A way of writing a name is rare when at most this many events use it. */
  maxHolders: number;
  sharedNames: number;
}): [string, string][] {
  const { names, checked, maxHolders } = input;
  const holders = new Map<string, Set<string>>();
  for (const [id, own] of names) {
    for (const variant of own.flat()) holders.set(variant, (holders.get(variant) ?? new Set()).add(id));
  }
  const rare = (variant: string) => holders.get(variant)!.size <= maxHolders;
  const rareNamesHeldBy = (from: string, to: string) => names.get(from)!
    .filter(name => name.some(variant => rare(variant) && holders.get(variant)!.has(to))).length;

  const pairs = new Map<string, [string, string]>();
  const add = (a: string, b: string) => {
    const pair: [string, string] = a < b ? [a, b] : [b, a];
    if (a !== b) pairs.set(pair.join(" "), pair);
  };
  for (const id of [...checked].sort()) {
    const sharing = new Set((names.get(id) ?? []).flat().filter(rare).flatMap(variant => [...holders.get(variant)!]));
    for (const other of sharing) {
      if (Math.min(rareNamesHeldBy(id, other), rareNamesHeldBy(other, id)) >= input.sharedNames) add(id, other);
    }
  }
  for (const [a, b] of input.related) if (checked.has(a) || checked.has(b)) add(a, b);
  return [...pairs].sort(([x], [y]) => x.localeCompare(y)).map(([, pair]) => pair);
}
