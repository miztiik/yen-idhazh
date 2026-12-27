/** What have the topic fits already seen of this tree: when the last full fit ran, and which events none has weighed? */
import type { TopicTree, TreeEvent } from "./declare-topic-tree";

/** The UTC day of the full fit the stored topics come from; null before any. */
export const lastFullFit = (tree: TopicTree) =>
  [...tree.topics.values()].map(topic => topic.fitted_on).sort().at(-1) ?? null;

/** An event a fit left out waits for the next full fit, unless new events gather around it first. */
export const isUnweighed = (event: TreeEvent) => event.topic_id === null && !event.weighed;
