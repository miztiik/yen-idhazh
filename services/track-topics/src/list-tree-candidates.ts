/** Which questions could one tree ask the judge, in strata, from what it decided and grouped? */
import { createHash } from "node:crypto";
import type { TreeFeature, TreeJudgeTask, TreeSubjectRole } from "@idhazh/common-contracts";
import { BROAD_BACKDROP_ANCHORS } from "../../cluster-stories/src/extract-event-anchors";
import { cosine, meanVector } from "./compare-vectors";
import { groupOf, type CaseGroup, type CaseTree, type JoinCandidate, type TreeGroup } from "./declare-case-tree";
import type { Story } from "./declare-topic-contracts";
import { storyKey } from "./replay-tree-setting";

export type CaseSubject = { story: Story; role: TreeSubjectRole; story_cluster_id: string; event_id: string | null };
export type CaseCandidate = {
  task: TreeJudgeTask; subjects: CaseSubject[]; features: TreeFeature[]; day_gap: number;
  /** The name a name_coverage or pill_check question asks about. */
  topic_name?: string;
  /** The event answer a fact_check question asks about. */
  claim?: string;
};
/** What may be drawn from a stratum; `build` gives its questions, or none when it turns out to hold none. */
export type CaseUnit = { key: string; build: () => CaseCandidate[] };
/** Every unit of a stratum asks up to `size` questions; a short stratum's quota goes to the others of its pool. */
export type CaseStratum = { pool: string; name: string; size: number; units: CaseUnit[] };
export type CandidateOptions = {
  near_miss_margin: number; rejection_margin: number; rare_name_max_events: number; cross_cluster_days: number;
};

export const GAP_BUCKETS = ["0_1", "2_4", "5_14", "15_plus"] as const;
export const gapBucket = (days: number) => days <= 1 ? "0_1" : days <= 4 ? "2_4" : days <= 14 ? "5_14" : "15_plus";
const BLOCK_REPORTS = 6;
const TOPIC_MEMBERS = 5;
const ODD_DRAWS = 3;

const dayOf = (story: Story) => Date.parse(`${story.date}T00:00:00Z`) / 86_400_000;
const firstDay = (group: CaseGroup) => Math.min(...group.stories.map(dayOf));
const lastDay = (group: CaseGroup) => Math.max(...group.stories.map(dayOf));
const shuffled = <Item>(items: readonly Item[], seed: string, idOf: (item: Item) => string): Item[] => {
  const rank = new Map(items.map(item => [item, createHash("sha256").update(`${seed}|${idOf(item)}`).digest("hex")]));
  return [...items].sort((a, b) => rank.get(a)!.localeCompare(rank.get(b)!));
};

type Held = { pool: string; name: string; size?: number; unit: CaseUnit };

function strataOf(held: readonly Held[]): CaseStratum[] {
  const strata = new Map<string, CaseStratum>();
  for (const { pool, name, size = 1, unit } of held) {
    const stratum = strata.get(name) ?? { pool, name, size, units: [] };
    stratum.units.push(unit);
    strata.set(name, stratum);
  }
  return [...strata.values()];
}

const ready = (key: string, candidate: CaseCandidate): CaseUnit => ({ key, build: () => [candidate] });

export function subjectOf(tree: CaseTree, groupId: string, role: TreeSubjectRole, story?: Story): CaseSubject {
  return { story: story ?? groupOf(tree, groupId).central, role, story_cluster_id: groupId,
    event_id: tree.eventOfGroup.get(groupId) ?? null };
}

/** Does this new cluster belong to the event made of these members, founder first? */
export function joinCase(
  tree: CaseTree, groupId: string, memberIds: readonly string[], features: TreeFeature[],
): CaseCandidate {
  const [founder, ...rest] = memberIds.map(id => groupOf(tree, id));
  const newest = [...rest].sort((a, b) => b.last_at - a.last_at || a.group_id.localeCompare(b.group_id)).slice(0, 3);
  const latest = Math.max(...[founder!, ...rest].map(lastDay));
  return {
    task: "event_join",
    subjects: [subjectOf(tree, groupId, "new_report"), subjectOf(tree, founder!.group_id, "founder"),
      ...newest.map(group => subjectOf(tree, group.group_id, "newest"))],
    features,
    day_gap: Math.max(0, firstDay(groupOf(tree, groupId)) - latest),
  };
}

function decisionFeatures(joined: boolean, candidate: JoinCandidate): TreeFeature[] {
  const weighed = Object.fromEntries((candidate.features ?? []).map(({ name, value }) => [name, value]));
  return Object.entries({
    joined: Number(joined), similarity: candidate.similarity, founder_similarity: candidate.founder_similarity,
    recent_passed: candidate.recent_passed, recent_members: candidate.recent_members,
    shared_names: candidate.shared_names, publication_gap_hours: candidate.publication_gap_hours,
    members: candidate.clusters, rank: candidate.rank, margin: candidate.margin,
    // The linker's own measures win, so a case holds exactly what a scorer would read.
    ...weighed,
  }).map(([name, value]) => ({ name, value }));
}

/** Only a case holding the linker's measures, the fixed rule's verdict among them, can teach or gate a scorer. */
export const holdsMeasures = (features: readonly TreeFeature[]) => features.some(({ name }) => name === "rule_passes");

/** A join a replay made, with what its linker measured then; `joined` says whether the tree in force makes it too. */
export function replayedJoinCase(tree: CaseTree, groupId: string, memberIds: readonly string[], joined: boolean) {
  const { candidate } = tree.decisions.find(one => one.group_id === groupId)!;
  return joinCase(tree, groupId, memberIds, decisionFeatures(joined, candidate!));
}

const namesOf = (group: TreeGroup) => [...group.anchors.namedAnchors]
  .filter(name => !BROAD_BACKDROP_ANCHORS.has(name) && !group.anchors.broadAnchors.has(name));

/** For each cluster, the latest earlier event outside its decision that shares a rare name, found by name alone. */
function rareNameCases(tree: CaseTree, maxEvents: number): { group_id: string; candidate: CaseCandidate }[] {
  const holders = new Map<string, Set<number>>();
  tree.events.forEach((event, index) => {
    for (const id of event.group_ids) {
      for (const name of namesOf(tree.groups.get(id)!)) holders.set(name, (holders.get(name) ?? new Set()).add(index));
    }
  });
  return tree.decisions.flatMap(decision => {
    const group = tree.groups.get(decision.group_id)!;
    const own = tree.eventOfGroup.get(group.group_id);
    let best: { members: string[]; latest: number } | null = null;
    for (const name of namesOf(group)) {
      const events = holders.get(name)!;
      if (events.size > maxEvents) continue;
      for (const index of events) {
        const event = tree.events[index]!;
        const members = event.group_ids.filter(id => tree.groups.get(id)!.first_at < group.first_at);
        if (event.event_id === own || members.length === 0 || members[0] === decision.candidate?.founder_id) continue;
        const latest = Math.max(...members.map(id => tree.groups.get(id)!.last_at));
        if (best === null || latest > best.latest) best = { members, latest };
      }
    }
    if (best === null) return [];
    const candidate = joinCase(tree, group.group_id, best.members, [
      { name: "joined", value: 0 }, { name: "members", value: best.members.length },
      { name: "publication_gap_hours", value: (group.first_at - best.latest) / 3_600_000 },
    ]);
    return [{ group_id: group.group_id, candidate }];
  });
}

/** Joins, near misses, rejections and rare-name-only pairs, each by the day gap. */
export function listJoinStrata(tree: CaseTree, floor: number, options: CandidateOptions): CaseStratum[] {
  const decided = tree.decisions.flatMap(({ group_id, joined, candidate }): Held[] => {
    if (candidate === null) return [];
    const kind = joined ? "join" : candidate.similarity >= floor - options.near_miss_margin ? "near"
      : candidate.similarity >= floor - options.rejection_margin ? "rejected" : null;
    if (kind === null) return [];
    const one = joinCase(tree, group_id, candidate.member_ids, decisionFeatures(joined, candidate));
    return [{ pool: joined ? "join" : "miss", name: `${kind}:${gapBucket(one.day_gap)}`, unit: ready(group_id, one) }];
  });
  const rare = rareNameCases(tree, options.rare_name_max_events).map(({ group_id, candidate }): Held =>
    ({ pool: "miss", name: `rare:${gapBucket(candidate.day_gap)}`, unit: ready(group_id, candidate) }));
  return strataOf([...decided, ...rare]);
}

const headlineKey = (story: Story) => story.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

function pairCase(tree: CaseTree, left: [TreeGroup, Story], right: [TreeGroup, Story], similarity: number): CaseCandidate {
  return {
    task: "same_occurrence",
    subjects: [subjectOf(tree, left[0].group_id, "first", left[1]), subjectOf(tree, right[0].group_id, "second", right[1])],
    features: [{ name: "similarity", value: similarity }],
    day_gap: Math.abs(dayOf(left[1]) - dayOf(right[1])),
  };
}

/** The groups near `group` in time and meaning, nearest first. */
function neighbours(tree: CaseTree, group: TreeGroup, floor: number, days: number) {
  const [first, last] = [firstDay(group), lastDay(group)];
  const found: { group: TreeGroup; similarity: number }[] = [];
  for (const other of tree.groups.values()) {
    if (other === group || firstDay(other) - last > days || first - lastDay(other) > days) continue;
    const similarity = cosine(group.vector, other.vector);
    if (similarity >= floor) found.push({ group: other, similarity });
  }
  return found.sort((a, b) => b.similarity - a.similarity || a.group.group_id.localeCompare(b.group.group_id));
}

/**
 * Pairs inside a story cluster, every pair weighing the same, and each cluster with its closest other one. The closest
 * one is looked up only for clusters the draw reaches, since that search reads every cluster.
 */
export function listPairStrata(tree: CaseTree, floor: number, options: CandidateOptions): CaseStratum[] {
  const held: Held[] = [];
  for (const group of tree.groups.values()) {
    for (const [index, first] of group.stories.entries()) {
      for (const second of group.stories.slice(index + 1)) {
        const name = headlineKey(first) === headlineKey(second) ? "mate_copy" : "mate";
        held.push({ pool: "mate", name, unit: {
          key: `${first.story_id}|${second.story_id}`,
          build: () => [pairCase(tree, [group, first], [group, second], 1)],
        } });
      }
    }
    held.push({ pool: "cross", name: "cross", unit: { key: group.group_id, build: () => {
      const [closest] = neighbours(tree, group, floor, options.cross_cluster_days);
      if (closest === undefined) return [];
      // Ordered by id, so the pair reads the same question whichever side the draw reached.
      const [left, right] = [group, closest.group].sort((a, b) => a.group_id.localeCompare(b.group_id));
      return [pairCase(tree, [left!, left!.central], [right!, right!.central], closest.similarity)];
    } } });
  }
  return strataOf(held);
}

function blockCase(tree: CaseTree, members: readonly [TreeGroup, Story][]): CaseCandidate {
  const days = members.map(([, story]) => dayOf(story));
  return {
    task: "block_grouping",
    subjects: members.map(([group, story]) => subjectOf(tree, group.group_id, "block", story)),
    features: [], day_gap: Math.max(...days) - Math.min(...days),
  };
}

/** Up to six related reports around a cluster with a copy, and the story sets whose pair verdicts disagree. */
export function listBlockStrata(
  tree: CaseTree, floor: number, options: CandidateOptions, contradictions: readonly (readonly string[])[] = [],
): CaseStratum[] {
  const held: Held[] = [...tree.groups.values()].filter(seed => seed.stories.length > 1).map(seed => ({
    pool: "block", name: "block", unit: { key: seed.group_id, build: () => {
      const members: [TreeGroup, Story][] = [
        ...seed.stories.slice(0, 3).map((story): [TreeGroup, Story] => [seed, story]),
        ...neighbours(tree, seed, floor, options.cross_cluster_days)
          .map(({ group }): [TreeGroup, Story] => [group, group.central]),
      ].slice(0, BLOCK_REPORTS);
      return members.length >= 3 ? [blockCase(tree, members)] : [];
    } },
  }));
  if (contradictions.length > 0) {
    const byKey = new Map([...tree.groups.values()].flatMap(group =>
      group.stories.map(story => [storyKey(story), [group, story] as [TreeGroup, Story]] as const)));
    for (const set of contradictions) {
      const members = set.map(key => byKey.get(key));
      if (members.every(member => member !== undefined) && members.length >= 3 && members.length <= BLOCK_REPORTS) {
        held.push({ pool: "block", name: "contradiction",
          unit: ready([...set].sort().join("|"), blockCase(tree, members as [TreeGroup, Story][])) });
      }
    }
  }
  return strataOf(held);
}

function headlineCase(
  tree: CaseTree, task: TreeJudgeTask, members: readonly { group_id: string; role: TreeSubjectRole; event_id: string }[],
): CaseCandidate {
  return {
    task, features: [], day_gap: 0,
    subjects: members.map(({ group_id, role, event_id }) => ({ ...subjectOf(tree, group_id, role), event_id })),
  };
}

/** Marks a case that checks one report of a live event against its earliest one, which scores only that. */
export const MEMBER_FEATURE = "member_check";

/** Every other story cluster of each event of the run's map, beside the event's earliest one in the window. */
export function listMemberStrata(tree: CaseTree): CaseStratum[] {
  const units = tree.events.flatMap(event => {
    const [earliest, ...others] = event.group_ids;
    return others.map(id => ({
      key: `${event.event_id} ${id}`,
      build: () => [joinCase(tree, id, [earliest!], [{ name: MEMBER_FEATURE, value: 1 }])],
    }));
  });
  return units.length === 0 ? [] : [{ pool: "member", name: "member", size: 1, units }];
}

/** A follows or related edge the run linked, between two story clusters. */
export type CaseRelation = { kind: "follows" | "related"; source_id: string; target_id: string; weight: number };

/** One question per newly linked pair whose two clusters the tree can show. */
export function listRelationStrata(tree: CaseTree, relations: readonly CaseRelation[]): CaseStratum[] {
  return strataOf(relations.flatMap(({ kind, source_id, target_id, weight }): Held[] => {
    if (![source_id, target_id].every(id => tree.groups.has(id) || tree.members.has(id))) return [];
    const subjects = [subjectOf(tree, source_id, "first"), subjectOf(tree, target_id, "second")];
    const [later, earlier] = subjects;
    return [{ pool: "edge", name: "edge", unit: ready(`${source_id}|${target_id}`, {
      task: "relation", subjects,
      features: [{ name: "relation_weight", value: weight }, { name: "follows", value: Number(kind === "follows") }],
      day_gap: Math.abs(dayOf(later!.story) - dayOf(earlier!.story)),
    }) }];
  }));
}

export type TopicLayout = {
  topics: readonly { topic_id: number; topic_key: string; centroid: readonly number[] }[];
  events: readonly {
    event_id: string; topic_id: number; group_ids: string[]; central_group_id: string; story_ids: string[];
  }[];
};

/** Odd-one-out sets for topics and events, and each topic beside its nearest one. */
export function listTopicStrata(map: TopicLayout, tree: CaseTree, seed: string): CaseStratum[] {
  const held: Held[] = [];
  const events = map.events.filter(event => event.group_ids.every(id => tree.groups.has(id)));
  const inTopic = new Map(map.topics.map(topic => [topic.topic_id,
    events.filter(event => event.topic_id === topic.topic_id)]));
  const paired = new Set<string>();
  for (const topic of map.topics) {
    const own = inTopic.get(topic.topic_id)!;
    const nearest = map.topics.filter(other => other !== topic && inTopic.get(other.topic_id)!.length > 0)
      .sort((a, b) => cosine(topic.centroid, b.centroid) - cosine(topic.centroid, a.centroid))[0];
    if (nearest === undefined) continue;
    const theirs = inTopic.get(nearest.topic_id)!;
    if (own.length >= TOPIC_MEMBERS) {
      held.push({ pool: "odd_event", name: "odd_event", size: ODD_DRAWS, unit: { key: topic.topic_key,
        build: () => Array.from({ length: ODD_DRAWS }, (_, draw) => {
          const picked = shuffled(own, `${seed}|${topic.topic_key}|${draw}`, event => event.event_id);
          const [intruder] = shuffled(theirs, `${seed}|${topic.topic_key}|${draw}|other`, event => event.event_id);
          return headlineCase(tree, "odd_event", [
            ...picked.slice(0, TOPIC_MEMBERS).map(event =>
              ({ group_id: event.central_group_id, role: "member" as const, event_id: event.event_id })),
            { group_id: intruder!.central_group_id, role: "intruder", event_id: intruder!.event_id },
          ]);
        }) } });
    }
    const pair = [topic.topic_key, nearest.topic_key].sort().join("|");
    if (paired.has(pair) || own.length < 2 || theirs.length < 2) continue;
    paired.add(pair);
    const largest = (list: typeof own, role: TreeSubjectRole) => [...list]
      .sort((a, b) => b.story_ids.length - a.story_ids.length || a.event_id.localeCompare(b.event_id)).slice(0, 3)
      .map(event => ({ group_id: event.central_group_id, role, event_id: event.event_id }));
    held.push({ pool: "duplicate", name: "duplicate", unit: ready(pair,
      headlineCase(tree, "duplicate_topic", [...largest(own, "group_a"), ...largest(theirs, "group_b")])) });
  }
  let centres: number[][] | undefined;
  const centre = (index: number) => (centres ??= events.map(event =>
    meanVector(event.group_ids.map(id => tree.groups.get(id)!.vector))))[index]!;
  events.forEach((event, index) => {
    if (event.group_ids.length < TOPIC_MEMBERS || events.length < 2) return;
    held.push({ pool: "odd_story", name: "odd_story", unit: { key: event.event_id, build: () => {
      let nearest = -1, score = -2;
      for (let other = 0; other < events.length; other++) {
        const similarity = other === index ? -2 : cosine(centre(index), centre(other));
        if (similarity > score) [nearest, score] = [other, similarity];
      }
      const members = event.group_ids
        .map(id => ({ id, similarity: cosine(tree.groups.get(id)!.vector, centre(index)) }))
        .sort((a, b) => b.similarity - a.similarity || a.id.localeCompare(b.id)).slice(0, TOPIC_MEMBERS);
      return [headlineCase(tree, "odd_story", [
        ...members.map(member => ({ group_id: member.id, role: "member" as const, event_id: event.event_id })),
        { group_id: events[nearest]!.central_group_id, role: "intruder", event_id: events[nearest]!.event_id },
      ])];
    } } });
  });
  return strataOf(held);
}
