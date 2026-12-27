/** Which new group of members keeps each earlier ID: most shared members, then earliest member, then ID order? */

export type HeirAllocation = {
  /** Earlier ID -> the group that keeps it. */
  heirs: Map<string, number>;
  /** Group -> the earlier ID it keeps. */
  assigned: Map<number, string>;
  /** Earlier ID -> the group sharing most of it, even when another ID keeps that group. */
  strongestClaim: Map<string, number>;
  /** Groups that share at least one member with an earlier ID. */
  claimed: Set<number>;
};

type Overlap<Time> = { id: string; group: number; shared: number; earliest: Time };

export function assignHeirIds<Member, Time extends number | bigint>(input: {
  earlier: readonly (readonly [id: string, members: readonly Member[]])[];
  /** The new group holding a member, or undefined when none does. */
  groupOf: (member: Member) => number | undefined;
  /** When a member first appeared; asked only of members a group holds. */
  firstSeenOf: (member: Member) => Time;
  compareIds: (left: string, right: string) => number;
}): HeirAllocation {
  const { groupOf, firstSeenOf, compareIds } = input;
  const overlaps: Overlap<Time>[] = [];
  for (const [id, members] of input.earlier) {
    const byGroup = new Map<number, Overlap<Time>>();
    for (const member of members) {
      const group = groupOf(member);
      if (group === undefined) continue;
      const at = firstSeenOf(member);
      const overlap = byGroup.get(group);
      if (overlap === undefined) {
        byGroup.set(group, { id, group, shared: 1, earliest: at });
      } else {
        overlap.shared++;
        if (at < overlap.earliest) overlap.earliest = at;
      }
    }
    overlaps.push(...byGroup.values());
  }
  overlaps.sort((left, right) =>
    right.shared - left.shared
    || (left.earliest < right.earliest ? -1 : left.earliest > right.earliest ? 1 : 0)
    || compareIds(left.id, right.id)
    || left.group - right.group
  );

  const allocation: HeirAllocation = {
    heirs: new Map(), assigned: new Map(), strongestClaim: new Map(), claimed: new Set(),
  };
  for (const { id, group } of overlaps) {
    if (!allocation.strongestClaim.has(id)) allocation.strongestClaim.set(id, group);
    allocation.claimed.add(group);
    if (!allocation.heirs.has(id) && !allocation.assigned.has(group)) {
      allocation.heirs.set(id, group);
      allocation.assigned.set(group, id);
    }
  }
  return allocation;
}
