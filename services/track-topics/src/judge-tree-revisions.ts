/** Which questions does the judge get about this run's event merges and splits? */
import type { Story } from "./declare-topic-contracts";
import type { TreeRevision } from "./declare-tree-stage-contracts";
import type { CaseCandidate, CaseStratum, CaseSubject } from "./list-tree-candidates";

/** The case features that mark a revision question, so it scores only the revision's or the proposal's precision. */
export const REVISION_FEATURES = { merge: "revision_merge", split: "revision_split", proposal: "merge_proposal" } as const;

const dayOf = (story: Story) => Date.parse(`${story.date}T00:00:00Z`) / 86_400_000;

/** Does the moved part's founding report belong to the event made of the kept founding and newest reports? */
function revisionCase(revision: TreeRevision, published: ReadonlyMap<string, Story>): CaseCandidate | null {
  const refs = [revision.report, ...revision.members];
  const stories = refs.map(ref => published.get(ref.story_id));
  if (stories.some(story => story === undefined)) return null;
  // The moved report is now in the event that took it: the heir of a merge, or the new event of a split.
  const movedInto = revision.kind === "merge" ? revision.event_id : revision.other_event_id;
  const subjects = refs.map((ref, at): CaseSubject => ({
    story: stories[at]!, role: at === 0 ? "new_report" : at === 1 ? "founder" : "newest",
    story_cluster_id: ref.cluster_id, event_id: at === 0 ? movedInto : revision.event_id,
  }));
  const latest = Math.max(...stories.slice(1).map(story => dayOf(story!)));
  return {
    task: "event_join", subjects, features: [{ name: REVISION_FEATURES[revision.kind], value: 1 }],
    day_gap: Math.max(0, dayOf(stories[0]!) - latest),
  };
}

export async function listRevisionStrata(
  revisions: readonly TreeRevision[], readDays: (days: readonly string[]) => Promise<readonly Story[]>,
): Promise<CaseStratum[]> {
  if (revisions.length === 0) return [];
  const days = [...new Set(revisions.flatMap(one => [one.report, ...one.members].map(ref => ref.day)))].sort();
  const published = new Map((await readDays(days)).map(story => [story.story_id, story]));
  return (["merge", "split", "proposal"] as const).map(kind => ({
    pool: REVISION_FEATURES[kind], name: REVISION_FEATURES[kind], size: 1,
    units: revisions.filter(revision => revision.kind === kind).flatMap(revision => {
      const candidate = revisionCase(revision, published);
      return candidate === null ? [] : [{ key: `${revision.event_id} ${revision.other_event_id}`, build: () => [candidate] }];
    }),
  }));
}
