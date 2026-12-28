/** Which vectors, newest members and names does an event keep as contributions join it? */
import type { RecentContribution } from "./declare-tree-records";

const KEPT_NAMES = 100;
const SIGNATURE_NAMES = 30;

/** A story that counts: the first of its text in its event. */
export type Contribution = RecentContribution & { meaning: readonly number[]; topic: readonly number[] };

export type EventVectors = {
  founder: number[];
  /** In the order of the event's `recent` list. */
  recent: number[][];
  sum: number[];
  count: number;
  topic: number[];
};

export type EventMemory = { vectors: EventVectors; recent: RecentContribution[]; names: [string, number][] };

/** The plain mean of `count` earlier vectors with mean `mean` and the added ones. */
export function extendMean(mean: readonly number[], count: number, added: readonly (readonly number[])[]): number[] {
  const total = count + added.length;
  return total === 0 ? [...mean] : mean.map((value, index) =>
    (value * count + added.reduce((sum, vector) => sum + vector[index]!, 0)) / total);
}

export const startEventMemory = (founder: readonly number[]): EventMemory => ({
  vectors: {
    founder: [...founder], recent: [], sum: founder.map(() => 0), count: 0, topic: founder.map(() => 0),
  },
  recent: [], names: [],
});

/** A written name and how many counting stories used it, most used first. */
function countNames(
  held: readonly (readonly [string, number])[], added: readonly (readonly string[])[],
): [string, number][] {
  const counts = new Map(held);
  for (const [name] of added) counts.set(name!, (counts.get(name!) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, KEPT_NAMES);
}

export function addContributions(memory: EventMemory, added: readonly Contribution[], recentMembers: number): EventMemory {
  const { vectors } = memory;
  const newest = [
    ...memory.recent.map((entry, index) => ({ entry, vector: vectors.recent[index]! })),
    ...added.map(({ story_id, at, names, meaning }) => ({ entry: { story_id, at, names }, vector: [...meaning] })),
  ].sort((a, b) => a.entry.at.localeCompare(b.entry.at) || a.entry.story_id.localeCompare(b.entry.story_id))
    .slice(-recentMembers);
  return {
    vectors: {
      founder: vectors.founder,
      recent: newest.map(row => row.vector),
      sum: vectors.sum.map((value, index) => added.reduce((sum, row) => sum + row.meaning[index]!, value)),
      count: vectors.count + added.length,
      topic: extendMean(vectors.topic, vectors.count, added.map(row => row.topic)),
    },
    recent: newest.map(row => row.entry),
    names: countNames(memory.names, added.flatMap(contribution => contribution.names)),
  };
}

/** A story that gained names: its recent entry takes them, and a counting story adds each new name once. */
export function addStoryNames(
  memory: EventMemory, story: { id: string; names: string[][]; contributes: boolean },
  added: readonly (readonly string[])[],
): EventMemory {
  return {
    vectors: memory.vectors,
    recent: memory.recent.map(entry => entry.story_id === story.id ? { ...entry, names: story.names } : entry),
    names: countNames(memory.names, story.contributes ? added : []),
  };
}

export const signatureOf = (name: string | null, names: readonly (readonly [string, number])[]) =>
  [...(name === null ? [] : [name]), ...names.slice(0, SIGNATURE_NAMES).map(([term]) => term)].join(" ");
