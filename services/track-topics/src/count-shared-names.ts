/** How many specific names do two stories or story clusters share? */

/** One name as each way it can be written: the full phrase first, then its parts or initials. */
export type Name = readonly string[];

const within = (part: string, whole: string) => ` ${whole} `.includes(` ${part} `);

export function sameName(left: Name, right: Name): boolean {
  return left.some(a => right.some(b => within(a, b) || within(b, a)));
}

/** Names that are one name ("trump" and "donald trump") joined into one, keeping their first-seen order. */
export function mergeNames(names: readonly Name[]): string[][] {
  const merged: string[][] = [];
  for (const name of names) {
    const joined = [...name];
    for (let at = merged.length - 1; at >= 0; at--) {
      if (sameName(merged[at]!, joined)) joined.unshift(...merged.splice(at, 1)[0]!);
    }
    merged.push([...new Set(joined)]);
  }
  return merged;
}

/** A name matching several on the other side still counts once. */
export function countSharedNames(left: readonly Name[], right: readonly Name[]): number {
  const matched = (from: readonly Name[], to: readonly Name[]) =>
    from.filter(name => to.some(other => sameName(name, other))).length;
  return Math.min(matched(left, right), matched(right, left));
}
