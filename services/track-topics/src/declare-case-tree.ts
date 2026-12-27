/** What tree do judge questions and scores read: its story clusters, its events and how each new cluster joined? */
import type { TreeFeature } from "@idhazh/common-contracts";
import { extractArticleEventAnchors, type EventAnchors } from "../../cluster-stories/src/extract-event-anchors";
import type { Story } from "./declare-topic-contracts";
import { storyTime } from "./read-story-document";

/** A story cluster as a question shows it. */
export type CaseGroup = {
  group_id: string;
  central: Story;
  /** The central story first. */
  stories: Story[];
  first_at: number;
  last_at: number;
};
/** A story cluster of the window, which pair and block questions also search. */
export type TreeGroup = CaseGroup & { vector: readonly number[]; anchors: EventAnchors };
export type CaseEvent = { event_id: string; group_ids: string[]; central_group_id: string };

/** What the linker weighed when a new cluster joined an event, or when it refused the closest one. */
export type JoinCandidate = {
  founder_id: string;
  /** The event's clusters before this one joined, founder first; a long event may list only its newest. */
  member_ids: string[];
  clusters: number;
  similarity: number;
  founder_similarity: number;
  recent_passed: number;
  recent_members: number;
  shared_names: number;
  publication_gap_hours: number;
  /** 1 plus the candidate events closer than this one. */
  rank: number;
  /** This event's similarity less the closest other candidate's, 0 standing for none. */
  margin: number;
  /** The join scorer's measures, absent when a question was drawn without the linker weighing the pair. */
  features?: readonly TreeFeature[];
};
export type CaseDecision = { group_id: string; joined: boolean; candidate: JoinCandidate | null };

export type CaseTree = {
  groups: ReadonlyMap<string, TreeGroup>;
  /** Clusters a decision names that lie outside the window. */
  members: ReadonlyMap<string, CaseGroup>;
  events: CaseEvent[];
  eventOfGroup: ReadonlyMap<string, string>;
  decisions: CaseDecision[];
};

export function makeCaseGroup(group_id: string, stories: Story[]): CaseGroup {
  const times = stories.map(storyTime);
  return { group_id, central: stories[0]!, stories, first_at: Math.min(...times), last_at: Math.max(...times) };
}

export const makeTreeGroup = (group_id: string, stories: Story[], vector: readonly number[]): TreeGroup =>
  ({ ...makeCaseGroup(group_id, stories), vector, anchors: extractArticleEventAnchors(stories[0]!) });

export const groupOf = (tree: CaseTree, id: string): CaseGroup => tree.groups.get(id) ?? tree.members.get(id)!;

export const mapEventOfGroup = (events: readonly CaseEvent[]) =>
  new Map(events.flatMap(event => event.group_ids.map(id => [id, event.event_id] as const)));
