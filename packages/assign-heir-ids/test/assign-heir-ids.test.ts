import { expect, test } from "bun:test";
import { assignHeirIds } from "../src/assign-heir-ids";

const byCodePoint = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;

function allocate(earlier: [string, string[]][], groups: string[][], firstSeen: Record<string, number> = {}) {
  const groupOf = new Map(groups.flatMap((members, index) => members.map(member => [member, index] as const)));
  return assignHeirIds({
    earlier, groupOf: member => groupOf.get(member), firstSeenOf: member => firstSeen[member] ?? 0,
    compareIds: byCodePoint,
  });
}

test("the group with most shared members keeps an ID, then the earliest member, then ID order", () => {
  const most = allocate([["x", ["a", "b", "c"]]], [["a"], ["b", "c"]]);
  expect(most.heirs).toEqual(new Map([["x", 1]]));
  expect(most.claimed).toEqual(new Set([0, 1]));

  const earliest = allocate([["x", ["a", "b"]]], [["a"], ["b"]], { a: 2, b: 1 });
  expect(earliest.heirs).toEqual(new Map([["x", 1]]));

  const order = allocate([["y", ["a"]], ["x", ["b"]]], [["a", "b"]]);
  expect(order.assigned).toEqual(new Map([[0, "x"]]));
  expect(order.strongestClaim).toEqual(new Map([["x", 0], ["y", 0]]));
});

test("an ID keeps one group and a group keeps one ID, whatever order the input comes in", () => {
  const earlier: [string, string[]][] = [["x", ["a", "b", "c"]], ["y", ["d", "e", "gone"]]];
  const groups = [["a", "b", "d"], ["c", "e"], ["new"]];
  const result = allocate(earlier, groups);
  expect(result.heirs).toEqual(new Map([["x", 0], ["y", 1]]));
  expect(result.assigned).toEqual(new Map([[0, "x"], [1, "y"]]));
  expect(result.strongestClaim).toEqual(new Map([["x", 0], ["y", 0]]));
  expect(allocate([...earlier].reverse(), groups)).toEqual(result);
});
