/** Which topics does a fit of these window events give, and which saved topics do they continue? */
import type { GraphAlias } from "@idhazh/store-graph/contracts";
import { countTopicNames } from "./apply-topic-revisions";
import { assignThreshold } from "./assign-story-topics";
import { assignTopicHeirs } from "./assign-topic-heirs";
import { documentText } from "./read-story-document";
import { cosine, meanVector } from "./compare-vectors";
import type { PreviousTopicMap, SweepRow, TopicMetrics, TopicSentence } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import type { TopicTree, TreeTopic } from "./declare-topic-tree";
import type { EventActivity } from "./measure-event-activity";
import { isUnweighed, lastFullFit } from "./read-fit-history";
import { findDuplicateTopics, weighTopicNames } from "./find-duplicate-topics";
import { fitStoryTopics, type TopicFit } from "./fit-story-topics";
import { keepsName } from "./keep-node-name";
import { distinctKeywords, keywordTitle } from "./label-story-topic";
import { matchTopics } from "./match-topic-keys";
import { pickTopicSentence } from "./pick-topic-sentence";
import type { ChangeLog } from "./record-graph-changes";
import { stripPublisherName } from "./strip-publisher-name";
import type { WindowEvent } from "./view-window-tree";

export type TreeTopicFit = {
  scores: Pick<TopicMetrics, "silhouette" | "dbcv" | "coherence_cv">;
  sweep: SweepRow[];
  /** Topic ID -> the sentences opening its most representative events. */
  sentences: Map<string, TopicSentence[]>;
  /** Merged topic ID -> the topic that took its events. */
  aliases: GraphAlias[];
};

export type TreeFitInput = {
  tree: TopicTree;
  events: readonly WindowEvent[];
  /** A full fit passes saved topic IDs on; a pass over the events no topic claims only adds topics. */
  continueTopics: boolean;
  previous: PreviousTopicMap | null;
  settings: TrackTopicsSettings;
  embed: (texts: string[]) => Promise<number[][]>;
  signal: AbortSignal;
  changes: ChangeLog;
  ruleVersion: string;
  baseSnapshotId: string | null;
  day: string;
  now: string;
  /** Each event's activity, so a topic's words follow what is current. */
  activity?: ReadonlyMap<string, EventActivity> | undefined;
};

async function fitEvents(input: TreeFitInput): Promise<TopicFit> {
  const { events, settings } = input;
  // Too few to make one topic, so none is clustered.
  if (events.length < settings.topics.hdbscan.min_cluster_size) {
    return {
      topics: events.map(() => -1), probabilities: events.map(() => 0), keywords: {}, representatives: {},
      scores: { silhouette: null, dbcv: null, coherence_cv: null }, sweep: [],
    };
  }
  return fitStoryTopics({
    // Publisher names are dropped from what names topics; the vectors are unchanged.
    documents: events.map(event => stripPublisherName(documentText(event.stories[0]!), event.stories[0]!.source_name)),
    vectors: events.map(event => event.topic),
    settings: settings.topics,
    embed: input.embed,
    signal: input.signal,
    weights: input.activity && events.map(event => input.activity!.get(event.event.id)?.activity ?? 0),
  });
}

/** The saved map's topic each new group of events best continues by the stories both held, for a new topic's name. */
function matchSavedTopics(input: TreeFitInput, groups: readonly (readonly WindowEvent[])[]) {
  const { previous, settings } = input;
  const saved = previous?.topics ?? [];
  const savedStories = saved.map(topic => previous!.story_groups
    .filter(group => group.topic_id === topic.topic_id).flatMap(group => group.story_ids));
  const held = new Set(previous?.story_groups.flatMap(group => group.story_ids) ?? []);
  const shared = new Set(input.events.flatMap(event => event.stories.map(story => story.story_id))
    .filter(id => held.has(id)));
  return matchTopics(
    groups.map(events => events.flatMap(event => event.stories.map(story => story.story_id))), savedStories, shared,
    settings.cadence,
  ).map(match => match === null ? null : { topic: saved[match.saved]!, overlap: match.overlap });
}

/** The topic most of these events had, when any had one. */
function mainSource(members: readonly WindowEvent[]): [string, number] | undefined {
  const counts = new Map<string, number>();
  for (const { event } of members) {
    if (event.topic_id !== null) counts.set(event.topic_id, (counts.get(event.topic_id) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
}

/** The topic most of these events had, when it lives on elsewhere: the new topic split from it. */
function splitSource(members: readonly WindowEvent[], keptIds: ReadonlySet<string>): string | null {
  const most = mainSource(members);
  return most !== undefined && most[1] * 2 > members.length && keptIds.has(most[0]) ? most[0] : null;
}

type Found = { label: number; members: WindowEvent[] };

/**
 * A fit never splits a saved topic into two parts the merge rule would put back together: parts mostly from one topic,
 * each other's nearest and sharing their heaviest names, stay one group.
 */
export function rejoinDuplicates(found: readonly Found[], settings: TrackTopicsSettings): Found[] {
  const terms = weighTopicNames(found.map(({ members }) => countTopicNames(members.map(row => row.event))),
    settings.tree.topic_term_count, settings.topics.ctfidf);
  const pairs = findDuplicateTopics(found.map(({ members }, at) => ({
    id: String(at), centroid: meanVector(members.map(row => row.topic)), terms: terms[at]!.map(word => word.term),
  })), settings.tree.topic_shared_terms);
  const joined = [...found];
  const dropped = new Set<number>();
  for (const [a, b] of pairs.map(pair => pair.map(Number))) {
    const [left, right] = [found[a!]!, found[b!]!];
    const source = mainSource(left.members)?.[0];
    if (source === undefined || source !== mainSource(right.members)?.[0]) continue;
    // The larger part keeps its words and representative events.
    const [keeper, other] = left.members.length >= right.members.length ? [a!, b!] : [b!, a!];
    joined[keeper] = { label: found[keeper]!.label, members: [...found[keeper]!.members, ...found[other]!.members] };
    dropped.add(other);
  }
  return joined.filter((_, at) => !dropped.has(at));
}

export async function fitTreeTopics(input: TreeFitInput): Promise<TreeTopicFit> {
  const { tree, events, continueTopics, settings, changes, ruleVersion } = input;
  const fit = await fitEvents(input);
  // A pass between full fits adds a topic only where most events are new, so what a fit left out is never regrouped.
  const grouped = [...new Set(fit.topics.filter(label => label >= 0))].sort((a, b) => a - b)
    .map(label => ({ label, members: events.filter((_, row) => fit.topics[row] === label) }))
    .filter(({ members }) => continueTopics
      || members.filter(row => isUnweighed(row.event)).length * 2 > members.length);
  const found = continueTopics ? rejoinDuplicates(grouped, settings) : grouped;
  const labels = found.map(held => held.label);
  const groups = found.map(held => held.members);
  const saved = continueTopics ? [...tree.topics.keys()].map(id => ({
    id, event_ids: events.filter(row => row.event.topic_id === id).map(row => row.event.id),
  })) : [];
  const heirs = assignTopicHeirs({
    saved, groups: groups.map(members => members.map(row => row.event.id)),
    firstSeenOf: id => Date.parse(tree.events.get(id)!.created_at), baseSnapshotId: input.baseSnapshotId,
  });
  const matches = matchSavedTopics(input, groups);
  const keptIds = new Set(heirs.ids.filter(id => tree.topics.has(id)));
  const splits = groups.map((members, at) => tree.topics.has(heirs.ids[at]!) ? null : splitSource(members, keptIds));
  const sentences = new Map<string, TopicSentence[]>();
  const lastFit = lastFullFit(tree);
  // Events that have left the window keep their topic, so they still count for its name.
  const fitted = new Set(events.map(row => row.event.id));
  const outside = [...tree.events.values()].filter(event => !fitted.has(event.id));

  groups.forEach((members, at) => {
    const id = heirs.ids[at]!;
    const existing = tree.topics.get(id);
    const centroid = meanVector(members.map(row => row.topic));
    const eventIds = members.map(row => row.event.id).sort();
    // A named event that left the hot tree stayed with its topic as a stub, so it still counts.
    const gone = (existing?.named_after ?? []).filter(event => !tree.events.has(event));
    const held = new Set([...eventIds, ...outside.filter(event => event.topic_id === id).map(event => event.id), ...gone]);
    const keywords = distinctKeywords((fit.keywords[String(labels[at])] ?? []).map(([term, score]) => ({ term, score })));
    const match = existing === undefined ? matches[at]! : null;
    const kept = existing !== undefined && existing.label_reason === null
      && keepsName(existing.named_after, held, settings.cadence.label_reuse_overlap) ? existing : null;
    const carried = match !== null && match.topic.label_reason === null
      && match.overlap >= settings.cadence.label_reuse_overlap ? match.topic : null;
    const topic: TreeTopic = {
      id,
      created_at: existing?.created_at ?? input.now,
      name: kept?.name ?? carried?.label ?? keywordTitle(keywords.map(keyword => keyword.term)),
      summary: kept?.summary ?? carried?.summary ?? null,
      label_reason: kept !== null || carried !== null ? null : "not_labelled",
      named_after: kept?.named_after ?? eventIds,
      first_seen: existing?.first_seen ?? match?.topic.first_seen ?? input.day,
      centroid,
      assign_threshold: assignThreshold(
        members.map(row => cosine(row.topic, centroid)), settings.topics.assign_percentile, settings.topics.assign_floor),
      keywords,
      runs_seen: existing?.runs_seen ?? 0,
      fitted_on: continueTopics ? input.day : lastFit ?? input.day,
    };
    tree.topics.set(id, topic);
    if (existing === undefined) {
      const source = splits[at] ?? null;
      changes.record({
        op: source === null ? "create" : "split", level: "topic", subject_id: source ?? id,
        from_ids: source === null ? [] : [source], to_ids: source === null ? [] : [id],
        evidence: { events: members.length },
        reason: source !== null ? "most of the new topic's events were in it"
          : continueTopics ? "a fit found it" : "events no topic claimed formed it",
      });
    } else if (topic.name !== existing.name) {
      changes.record({ op: "rename", level: "topic", subject_id: id, reason: "it kept too few of its named events" });
    }
    for (const { event, topic: vector } of members) {
      const weight = cosine(vector, centroid);
      if (event.topic_id !== id) {
        changes.record({
          op: event.topic_id === null ? "join" : "reassign", level: "event", subject_id: event.id,
          from_ids: event.topic_id === null ? [] : [event.topic_id], to_ids: [id], weight, reason: "a fit placed it",
        });
      }
      event.topic_id = id;
      event.topic_weight = { value: weight, version: ruleVersion };
    }
    sentences.set(id, (fit.representatives[String(labels[at])] ?? [])
      .map(row => pickTopicSentence(events[row]!.stories[0]!, settings.labels.sentence_chars)));
  });

  for (const [row, { event }] of events.entries()) {
    if (!continueTopics || fit.topics[row]! >= 0 || event.topic_id === null) continue;
    changes.record({
      op: "retract", level: "event", subject_id: event.id, from_ids: [event.topic_id],
      reason: "a fit left it in no topic",
    });
    event.topic_id = null;
    event.topic_weight = null;
  }

  const aliases: GraphAlias[] = [];
  for (const [old, heir] of [...heirs.merged].sort(([a], [b]) => a.localeCompare(b))) {
    // Events outside the window move too; their old weight was to another centre.
    for (const event of tree.events.values()) {
      if (event.topic_id !== old) continue;
      event.topic_id = heir;
      event.topic_weight = null;
    }
    tree.topics.delete(old);
    aliases.push({ old_id: old, new_id: heir, created_at: input.now });
    changes.record({
      op: "merge", level: "topic", subject_id: heir, from_ids: [old], to_ids: [heir],
      reason: "most of its events are in it now",
    });
  }
  for (const { event } of events) event.weighed = true;
  return { scores: fit.scores, sweep: fit.sweep, sentences, aliases };
}
