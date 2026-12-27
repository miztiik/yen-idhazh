/** How does a topic-tree case carry the topic name it asks about, in a feature list that holds only numbers? */
import type { TreeFeature } from "../schemas/topic-tree-cases-row.schema";

const NAME_FEATURE = /^topic_name_(\d+)$/;
const isCodePoint = (value: number | undefined): value is number =>
  value !== undefined && Number.isInteger(value) && value >= 0 && value <= 0x10ffff;

/** One feature per code point of the name, numbered in order. */
export const nameFeatures = (name: string): TreeFeature[] =>
  [...name].map((character, index) => ({ name: `topic_name_${index}`, value: character.codePointAt(0)! }));

export const holdsNameFeature = (features: readonly TreeFeature[]) =>
  features.some(feature => NAME_FEATURE.test(feature.name));

/** The name the features spell, or null when they spell none. */
export function readTopicName(features: readonly TreeFeature[]): string | null {
  const points = new Map(features.flatMap(({ name, value }) => {
    const index = NAME_FEATURE.exec(name)?.[1];
    return index === undefined ? [] : [[Number(index), value] as const];
  }));
  const ordered = Array.from({ length: points.size }, (_, index) => points.get(index));
  return ordered.length > 0 && ordered.every(isCodePoint) ? String.fromCodePoint(...ordered) : null;
}
