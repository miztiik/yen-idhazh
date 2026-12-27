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

const unaccent = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "");
const phrase = (anchor: string) => unaccent(anchor).toLowerCase().replaceAll("_", " ");
// Hyphens, apostrophes, middle initials and particles stay inside one name ("Kim Jong-un", "Robert F. Kennedy").
const CAPITALISED_RUN = /(?:(?:al|el)-)?\p{Lu}[\p{L}\p{N}'\u2019-]*(?:[ \t]+(?:(?:of|de|da|del|van|der|von|al|bin|ibn)[ \t]+|\p{Lu}\.[ \t]*)*(?:(?:al|el)-)?\p{Lu}[\p{L}\p{N}'\u2019-]*)*/gu;

/** The names a report writes as capitalised runs, each with the initials of a long one ("bjp"). */
function writtenNames(text: string): string[][] {
  // A possessive ends a name: "Trump's Senate" is two.
  return (unaccent(text).replace(/['\u2019]s\b/gu, ",").match(CAPITALISED_RUN) ?? []).map(run => {
    const words = run.toLowerCase().split(/\s+/u);
    const initials = words.filter(word => !["of", "the", "jr", "sr"].includes(word)).map(word => word[0]).join("");
    return words.length >= 3 ? [words.join(" "), initials] : [words.join(" ")];
  });
}

/** Shared specific names, counting every token of one written name as one ("donald", "trump"; "york", "new_york"). */
function sharedNames(left: LinkableGroup, right: LinkableGroup): number {
  const names = [...left.anchors.namedAnchors].filter(anchor => right.anchors.namedAnchors.has(anchor)
    && !BROAD_BACKDROP_ANCHORS.has(anchor) && !left.anchors.broadAnchors.has(anchor)).map(phrase);
  if (names.length < 2) return names.length;
  const written = [...writtenNames(left.text), ...writtenNames(right.text)];
  const within = (name: string, whole: string) => ` ${whole} `.includes(` ${name} `);
  const holds = (forms: string[], name: string) => within(name, forms[0]!) || forms[1] === name;
  const oneName = (a: string, b: string) => within(a, b) || within(b, a)
    || written.some(forms => holds(forms, a) && holds(forms, b));
  const owner = names.map((_, index) => index);
  const root = (index: number): number => owner[index] === index ? index : root(owner[index]!);
  names.forEach((first, i) => names.forEach((second, j) => {
    if (i < j && oneName(first, second)) owner[root(j)] = root(i);
  }));
  return new Set(names.map((_, index) => root(index))).size;
}

function shareADate(left: EventAnchors, right: EventAnchors): boolean {
  for (const date of left.explicitDates) if (right.explicitDates.has(date)) return true;
  return false;
}

function linkScore(
  group: LinkableGroup, event: OpenEvent, similarity: number, policy: TrackTopicsSettings["events"],
): number | null {
  if (similarity < policy.anchored_similarity) return null;
  if (compareAnchors(group, event.central, similarity, policy) === "veto") return null;
  if (similarity < policy.link_similarity) {
    const shared = sharedNames(group, event.central);
    if (shared < policy.anchored_shared && !(shared >= 1 && shareADate(group.anchors, event.central.anchors))) return null;
  }
  return similarity;
}

// An override ceiling of 0 keeps the country-clash veto and drops date and number vetoes:
// a developing story's dates and figures change from day to day.
const compareAnchors = (
  group: LinkableGroup, central: LinkableGroup, similarity: number, policy: TrackTopicsSettings["events"],
) => compareEventAnchors(group.anchors, central.anchors, similarity, {
  anchor_override_ceiling: 0, uncorroborated_merge_ceiling: policy.uncorroborated_ceiling,
}).status;

/** What the linker knew about one event when it weighed a group against it, before the group joined. */
export type JoinCandidate = {
  founder_id: string;
  /** The event's members before this group joined, oldest first. */
  member_ids: string[];
  similarity: number;
  shared_names: number;
  shared_date: boolean;
  vetoed: boolean;
  publication_gap_hours: number;
  /** 1 plus the open events closer than this one. */
  rank: number;
  /** This event's similarity less the closest other open event's, 0 standing for none. */
  margin: number;
};
/** The event a group joined, or the closest one refused when it started its own; null when none was open. */
export type JoinDecision = { group_id: string; joined: boolean; candidate: JoinCandidate | null };

/** `similarity` holds each open event's similarity to the group, in the order of `open`. */
function describeJoin(
  group: LinkableGroup, open: readonly OpenEvent[], similarity: Float64Array, joined: number,
  policy: TrackTopicsSettings["events"],
): JoinDecision {
  let chosen = joined;
  for (let at = 0; joined < 0 && at < open.length; at++) if (chosen < 0 || similarity[at]! > similarity[chosen]!) chosen = at;
  if (chosen < 0) return { group_id: group.group_id, joined: false, candidate: null };
  const event = open[chosen]!, own = similarity[chosen]!;
  let closer = 0, next = 0;
  for (let at = 0; at < open.length; at++) {
    if (at === chosen) continue;
    if (similarity[at]! > own) closer++;
    next = Math.max(next, similarity[at]!);
  }
  return { group_id: group.group_id, joined: joined >= 0, candidate: {
    founder_id: event.members[0]!.group_id,
    member_ids: event.members.map(member => member.group_id),
    similarity: own,
    shared_names: sharedNames(group, event.central),
    shared_date: shareADate(group.anchors, event.central.anchors),
    vetoed: compareAnchors(group, event.central, own, policy) === "veto",
    publication_gap_hours: (group.first_at - event.last_at) / 3_600_000,
    rank: closer + 1,
    margin: own - next,
  } };
}

export function linkStoryEvents(
  groups: readonly LinkableGroup[],
  policy: TrackTopicsSettings["events"],
  record?: (decision: JoinDecision) => void,
): { group_ids: string[]; central_group_id: string }[] {
  const window = policy.join_window_hours * 3_600_000;
  const events: OpenEvent[] = [];
  let open: OpenEvent[] = [];
  for (const group of [...groups].sort((a, b) => a.first_at - b.first_at || a.group_id.localeCompare(b.group_id))) {
    open = open.filter(event => event.last_at >= group.first_at - window);
    const similarity = new Float64Array(open.length);
    let best = -1, bestScore = 0;
    for (let at = 0; at < open.length; at++) {
      similarity[at] = cosine(group.vector, open[at]!.central.vector);
      const score = linkScore(group, open[at]!, similarity[at]!, policy);
      if (score !== null && (best < 0 || score > bestScore)) [best, bestScore] = [at, score];
    }
    record?.(describeJoin(group, open, similarity, best, policy));
    if (best < 0) {
      const event = { members: [group], central: group, last_at: group.last_at };
      events.push(event);
      open.push(event);
      continue;
    }
    const event = open[best]!;
    event.members.push(group);
    event.last_at = Math.max(event.last_at, group.last_at);
    event.central = orderByCentrality(event.members.slice(-CENTRALITY_SAMPLE), member => member.vector)[0]!;
  }
  return events.map(event => ({
    group_ids: event.members.map(member => member.group_id),
    central_group_id: event.central.group_id,
  }));
}
