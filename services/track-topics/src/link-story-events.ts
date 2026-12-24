/** Which story groups report the same happening on different days? */
import { compareEventAnchors } from "../../cluster-stories/src/compare-event-anchors";
import { BROAD_BACKDROP_ANCHORS, type EventAnchors } from "../../cluster-stories/src/extract-event-anchors";
import { cosine, orderByCentrality } from "./compare-vectors";
import type { TrackTopicsSettings } from "./declare-topic-settings";

export type LinkableGroup = {
  group_id: string;
  /** The central report's title and summary, read to tell one name from two. */
  text: string;
  vector: readonly number[];
  anchors: EventAnchors;
  first_at: number;
  last_at: number;
};

type OpenEvent = { members: LinkableGroup[]; central: LinkableGroup; last_at: number };

// The central member of a long-running event is re-chosen from its newest members only.
const CENTRALITY_SAMPLE = 50;

const fold = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
const words = (anchor: string) => anchor.replaceAll("_", " ").replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/** Shared specific names, counting words that stand side by side in either report ("Donald Trump") as one. */
function sharedNames(left: LinkableGroup, right: LinkableGroup): number {
  const names = [...left.anchors.namedAnchors].filter(anchor => right.anchors.namedAnchors.has(anchor)
    && !BROAD_BACKDROP_ANCHORS.has(anchor) && !left.anchors.broadAnchors.has(anchor));
  if (names.length < 2) return names.length;
  const text = fold(`${left.text}\n${right.text}`);
  const beside = (a: string, b: string) => new RegExp(`\\b${words(a)}\\s+${words(b)}\\b`, "u").test(text);
  const owner = names.map((_, index) => index);
  const root = (index: number): number => owner[index] === index ? index : root(owner[index]!);
  names.forEach((first, i) => names.forEach((second, j) => {
    if (i < j && (beside(first, second) || beside(second, first))) owner[root(j)] = root(i);
  }));
  return new Set(names.map((_, index) => root(index))).size;
}

function shareADate(left: EventAnchors, right: EventAnchors): boolean {
  for (const date of left.explicitDates) if (right.explicitDates.has(date)) return true;
  return false;
}

function linkScore(group: LinkableGroup, event: OpenEvent, policy: TrackTopicsSettings["events"]): number | null {
  const similarity = cosine(group.vector, event.central.vector);
  if (similarity < policy.anchored_similarity) return null;
  // An override ceiling of 0 keeps the country-clash veto and drops date and number vetoes:
  // a developing story's dates and figures change from day to day.
  const comparison = compareEventAnchors(group.anchors, event.central.anchors, similarity, {
    anchor_override_ceiling: 0, uncorroborated_merge_ceiling: policy.uncorroborated_ceiling,
  });
  if (comparison.status === "veto") return null;
  if (similarity < policy.link_similarity) {
    const shared = sharedNames(group, event.central);
    if (shared < policy.anchored_shared && !(shared >= 1 && shareADate(group.anchors, event.central.anchors))) return null;
  }
  return similarity;
}

export function linkStoryEvents(
  groups: readonly LinkableGroup[],
  policy: TrackTopicsSettings["events"],
): { group_ids: string[]; central_group_id: string }[] {
  const window = policy.join_window_hours * 3_600_000;
  const events: OpenEvent[] = [];
  let open: OpenEvent[] = [];
  for (const group of [...groups].sort((a, b) => a.first_at - b.first_at || a.group_id.localeCompare(b.group_id))) {
    open = open.filter(event => event.last_at >= group.first_at - window);
    let best: { event: OpenEvent; score: number } | null = null;
    for (const event of open) {
      const score = linkScore(group, event, policy);
      if (score !== null && (best === null || score > best.score)) best = { event, score };
    }
    if (best === null) {
      const event = { members: [group], central: group, last_at: group.last_at };
      events.push(event);
      open.push(event);
      continue;
    }
    const { event } = best;
    event.members.push(group);
    event.last_at = Math.max(event.last_at, group.last_at);
    event.central = orderByCentrality(event.members.slice(-CENTRALITY_SAMPLE), member => member.vector)[0]!;
  }
  return events.map(event => ({
    group_ids: event.members.map(member => member.group_id),
    central_group_id: event.central.group_id,
  }));
}
