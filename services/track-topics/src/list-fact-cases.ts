/** Which of the events' who, what, whom, where, when, why and how answers can the judge check against their reports? */
import { createHash } from "node:crypto";
import type { StoryEvent, TopicMap } from "./declare-topic-contracts";
import type { EventFacts } from "./declare-view-facts";
import type { CaseStratum, CaseSubject, CaseUnit } from "./list-tree-candidates";

/** Marks a case whose answer a model wrote from the reports, which scores apart from the answers read as facts. */
export const EXPLANATION_FEATURE = "explanation";
const MAX_REPORTS = 6;
const STATED = [["who", "Who"], ["what", "What"], ["whom", "Whom"], ["where", "Where"], ["when", "When"]] as const;
const REASONED = [["why", "Why"], ["how", "How"]] as const;

/** One answer and the reports it came from. */
type Claim = { claim: string; story_ids: readonly string[] };

const rank = (seed: string, key: string) => createHash("sha256").update(`${seed}|${key}`).digest("hex");

export function listFactStrata(
  records: readonly EventFacts[], map: Pick<TopicMap, "events" | "story_groups" | "stories">, seed: string,
): CaseStratum[] {
  const stories = new Map(map.stories.map(story => [story.story_id, story]));
  const groupOf = new Map(map.story_groups.flatMap(group => group.story_ids.map(id => [id, group.group_id] as const)));
  const recordOf = new Map(records.map(record => [record.event_id, record]));

  const statedBy = (event: StoryEvent): Claim[] => {
    const record = recordOf.get(event.event_id);
    if (record === undefined) return [];
    // A value none of whose reports the map holds could not be read by the judge.
    return STATED.flatMap(([slot, label]) => record[slot].filter(value => value.story_ids.some(id => stories.has(id)))
      .map(value => ({ claim: `${label}: ${value.value}`, story_ids: value.story_ids })));
  };
  const reasonedBy = ({ explanation }: StoryEvent): Claim[] => REASONED.flatMap(([ask, label]) => {
    const text = explanation?.[ask];
    return text ? [{ claim: `${label}: ${text}`, story_ids: explanation!.report_story_ids }] : [];
  });

  /** One unit per event, asking one of its answers, picked by the run's seed. */
  const unitsOf = (claimsOf: (event: StoryEvent) => Claim[], explained: boolean): CaseUnit[] => map.events.flatMap(event => {
    const claims = claimsOf(event);
    if (claims.length === 0) return [];
    return [{ key: event.event_id, build: () => {
      const [asked] = [...claims].sort((a, b) =>
        rank(seed, `${event.event_id}|${a.claim}`).localeCompare(rank(seed, `${event.event_id}|${b.claim}`)));
      // The answer's own reports first, then the event's others, which may deny it.
      const ids = [...new Set([...asked!.story_ids, ...event.story_ids])].filter(id => stories.has(id));
      const subjects = ids.slice(0, MAX_REPORTS).map((id): CaseSubject =>
        ({ story: stories.get(id)!, role: "member", story_cluster_id: groupOf.get(id)!, event_id: event.event_id }));
      return subjects.length === 0 ? [] : [{
        task: "fact_check", claim: asked!.claim, subjects, day_gap: 0,
        features: [{ name: EXPLANATION_FEATURE, value: Number(explained) }],
      }];
    } }];
  });

  return ([["fact", unitsOf(statedBy, false)], ["explanation", unitsOf(reasonedBy, true)]] as const)
    .flatMap(([name, units]) => units.length === 0 ? [] : [{ pool: name, name, size: 1, units }]);
}
