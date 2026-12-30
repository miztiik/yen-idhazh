/** Draw questions from a tree, score replays on the answers and adopt a trial setting only on evidence. */
import { describe, expect, test } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  deriveUrlKey, listPlantedTreeCases, TopicTreeCasesRowContract, TopicTreeCasesRowReadContracts,
  TreeSettingTrialsRowContract, TreeSettingTrialsRowReadContracts, type HotStories, type TopicTreeCasesRow,
  type TopicTreeVerdictsRow,
} from "@idhazh/common-contracts";
import { SimilarityCanariesSchema } from "@idhazh/common-contracts/similarity-judge/canaries";
import { auditJudgedCases } from "../src/audit-judged-cases";
import { applyTreeSetting, decideEventTrial, encodeTreeSetting, listEventCandidates } from "../src/decide-tree-trial";
import type { StoryNameRule } from "../src/declare-fact-settings";
import { loadJoinScorerSettings, readJoinFeatures, type JoinScorer } from "../src/declare-join-scorer";
import { loadQualitySettings } from "../src/declare-quality-settings";
import { loadTrackTopicsSettings } from "../src/declare-topic-settings";
import { TopicMapSchema, TRACK_TOPICS_VERSION, type Story, type TopicMap } from "../src/declare-topic-contracts";
import type { TreeDecision, TreeRelation } from "../src/declare-tree-stage-contracts";
import { digestTreeSetting } from "../src/digest-tree-setting";
import { drawTreeCases, treeCaseId } from "../src/draw-tree-cases";
import { persistRunRows } from "../src/file-run-rows";
import { freezeReplaySet, labelsOfTree } from "../src/freeze-replay-set";
import { listRevisionStrata } from "../src/judge-tree-revisions";
import type { KeptStoryFacts } from "../src/keep-story-facts";
import {
  mergeTreeDecisions, readCarriedDecisions, TREE_DECISIONS_FILE, writeTreeDecisions, type TreeDecisions,
} from "../src/hold-tree-decisions";
import { listFactStrata } from "../src/list-fact-cases";
import { listNameStrata } from "../src/list-name-cases";
import { listPillStrata } from "../src/list-pill-cases";
import { listMemberStrata, type CaseCandidate } from "../src/list-tree-candidates";
import { loadMetricRegistry } from "../src/load-metric-registry";
import { liveQuotas } from "../src/plan-tree-draw";
import { labelsOfRow, listAnsweredCases, readTreeHistory, resolveVerdicts } from "../src/read-judged-cases";
import { listConfirmedMerges } from "../src/read-confirmed-merges";
import { readSettingsInForce } from "../src/read-settings-in-force";
import { replayTreeSetting, storyKey } from "../src/replay-tree-setting";
import { runTreeJudging, type TreeJudgingInput } from "../src/run-tree-judging";
import { listScorerExamples } from "../src/run-scorer-versions";
import { scoreEventJoin } from "../src/score-event-join";
import { compareTallies, measureWithIntervals, tallyCase, type JudgedCase } from "../src/score-reference-groups";
import { viewRunTree } from "../src/view-run-tree";

const root = join(import.meta.dir, "../../..");
const committedSettings = await loadTrackTopicsSettings(root);
// The join scenarios here are built around a 0.88 floor, whatever floor config commits.
const settings = { ...committedSettings, events: { ...committedSettings.events, link_similarity: 0.88 } };
const scorerSettings = await loadJoinScorerSettings(root);
const registry = await loadMetricRegistry(root);
const committed = (await loadQualitySettings(root)).judged!;
// The December stories below sit in these windows, whatever days config freezes.
const judged = { ...committed, min_trial_cases: 1, min_different_event_cases: 1,
  tune: { from: "2026-12-10", to: "2026-12-13" }, holdout: { from: "2026-12-14", to: "2026-12-17" },
  bootstrap: { resamples: 200, confidence: 0.95 } };
const planted = listPlantedTreeCases(SimilarityCanariesSchema.parse(JSON.parse(
  await readFile(join(root, "config/judges/content-similarity-canaries.json"), "utf8"))).tree_cases);
const bootstrap = { ...judged.bootstrap, seed: "2026-12-27" };

const key = (text: string) => createHash("sha256").update(text).digest("hex");

describe("scoring a replay", () => {
  const subjects = ["a", "b", "c", "d"].map(name => ({ story_key: key(name), role: "block" as const }));
  const block: JudgedCase = {
    case_id: "block", task: "block_grouping", weight: 4, day_gap: 1, subjects, agreed: true,
    answer: JSON.stringify({ events: [[key("a"), key("b"), key("c")], [key("d")]], occurrences: [[key("a")], [key("b")], [key("c")], [key("d")]] }),
    answer_swapped: null,
  };
  const join_: JudgedCase = {
    case_id: "join", task: "event_join", weight: 2, day_gap: 3, agreed: true, answer: "NO", answer_swapped: "NO",
    subjects: [{ story_key: key("a"), role: "new_report" }, { story_key: key("d"), role: "founder" }],
  };
  const labels = (events: Record<string, string>) => ({
    cluster: (story: string) => `c-${story}`, event: (story: string) => events[story],
  });
  const tree = { [key("a")]: "x", [key("b")]: "x", [key("c")]: "y", [key("d")]: "x" };
  const renamed = Object.fromEntries(Object.entries(tree).map(([story, event]) => [story, `renamed-${event}`]));

  test("renaming a tree's ids changes no score, interval or gain", () => {
    const tallies = (events: Record<string, string>) => [block, join_].map(one => tallyCase(one, labels(events)));
    expect(measureWithIntervals(tallies(renamed), bootstrap)).toEqual(measureWithIntervals(tallies(tree), bootstrap));
    for (const held of compareTallies(tallies(tree), tallies(renamed), bootstrap).values()) {
      expect([held.gain, held.low, held.high]).toEqual([0, 0, 0]);
    }
  });

  test("an unstated answer counts against a why or how, and says nothing about a parsed fact", () => {
    const asked = (explained: boolean, answer: string): JudgedCase => ({
      case_id: `${explained}-${answer}`, task: "fact_check", weight: 2, day_gap: 0, agreed: true, answer,
      answer_swapped: answer, subjects: [{ story_key: key("a"), role: "member" }], ...explained ? { explained } : {},
    });
    const tallies = [false, true].flatMap(explained => ["YES", "NO", "UNCLEAR"].map(answer =>
      tallyCase(asked(explained, answer), labels(tree))));
    expect(measureWithIntervals(tallies, bootstrap).map(value => [value.metric_id, value.numerator, value.denominator]))
      .toEqual([["event_fact_precision", 2, 4], ["event_explanation_support", 2, 6]]);
  });

  test("a held-out headline scores coverage, a neighbour's the names that cover it too", () => {
    const asked = (role: "held_out" | "foil", answer: string): JudgedCase => ({
      case_id: `${role}-${answer}`, task: "name_coverage", weight: 2, day_gap: 0, agreed: true,
      answer, answer_swapped: answer, subjects: [{ story_key: key(role), role }],
    });
    const tallies = [asked("held_out", "YES"), asked("held_out", "NO"), asked("foil", "YES")]
      .map(one => tallyCase(one, labels(tree)));
    expect(measureWithIntervals(tallies, bootstrap).map(value => [value.metric_id, value.numerator, value.denominator]))
      .toEqual([["topic_name_coverage", 2, 4], ["topic_name_foil_share", 2, 2]]);
  });

  test("a wrong join is counted by its weight and day gap, and a block scores B-Cubed against the judge", () => {
    const values = new Map(measureWithIntervals([tallyCase(join_, labels(tree))], bootstrap)
      .map(value => [value.metric_id, value]));
    expect(values.get("event_wrong_join_share_gap_2_4")).toMatchObject({ numerator: 2, denominator: 2 });
    const scores = new Map(measureWithIntervals([tallyCase(block, labels(tree))], bootstrap)
      .map(value => [value.metric_id, value.numerator / value.denominator]));
    // Predicted {a b d} and {c} against gold {a b c} and {d}: a and b are 2/3 pure and 2/3 complete.
    expect(scores.get("event_b_cubed_precision")).toBeCloseTo((2 / 3 + 2 / 3 + 1 / 3 + 1) / 4, 10);
    expect(scores.get("event_b_cubed_recall")).toBeCloseTo((2 / 3 + 2 / 3 + 1 / 3 + 1) / 4, 10);
    expect(scores.get("cluster_b_cubed_precision")).toBe(1);
  });

  test("a trial is adopted only when it surely joins fewer different events under the missed-join ceiling", () => {
    // A gain here is the candidate's share less the current one, so below zero is fewer wrong joins.
    const comparison = (gain: number, low: number, high = gain + 0.05) => ({ current: 0.5, candidate: 0.5 + gain, gain, low, high });
    // The reference floors miss 14% of the judged joins to one event; the candidate misses `share` of them.
    const againstReference = (share: number) => new Map([["event_missed_join_share",
      { current: 0.14, candidate: share, gain: share - 0.14, low: share - 0.14, high: share - 0.14 }]]);
    const trial = (tune: [string, ReturnType<typeof comparison>][], holdoutGain: number, weakest = 0.9, missed = 0.14) =>
      decideEventTrial({
        tune: new Map(tune), tuneAgainstReference: againstReference(missed),
        holdout: new Map([["event_wrong_join_share", comparison(holdoutGain, holdoutGain - 0.1)]]),
        weakest: { current: { low: 0.88, high: 0.91 }, candidate: { low: weakest - 0.02, high: weakest } },
        maxMissedJoinRise: 0.05, tuneDifferentCases: 10, minDifferentCases: 10,
      });
    const decide = (...args: Parameters<typeof trial>) => trial(...args).status;
    const fewer: [string, ReturnType<typeof comparison>] = ["event_wrong_join_share", comparison(-0.1, -0.2, -0.02)];
    expect(trial([fewer], 0)).toMatchObject({ status: "active", gain: 0.1, gain_low: 0.02, gain_high: 0.2 });
    expect(decide([["event_wrong_join_share", comparison(-0.1, -0.2, 0.01)]], 0)).toBe("held");
    expect(decide([fewer], 0, 0.9, 0.19)).toBe("active");
    // Over the ceiling is held however little more it misses than the setting in force.
    expect(trial([fewer, ["event_missed_join_share", comparison(0, 0, 0)]], 0, 0.9, 0.2))
      .toMatchObject({ status: "held", reason: "missed joins 20.0%, over the ceiling of 19.0%" });
    expect(decide([fewer, ["event_ceaf_e_f1", comparison(-0.1, -0.2, -0.01)]], 0)).toBe("held");
    expect(decide([fewer], 0.01)).toBe("held");
    expect(decide([fewer], 0, 0.87)).toBe("held");
    // A veto that only might be worse, and a weakest link whose intervals overlap, do not block.
    expect(decide([fewer, ["event_ceaf_e_f1", comparison(-0.02, -0.1, 0.05)]], 0, 0.89)).toBe("active");
  });

  test("one judged join to another event cannot adopt, though every resample that draws it agrees", () => {
    const cases = Array.from({ length: 30 }, (_, n): JudgedCase => ({
      case_id: `join-${n}`, task: "event_join", weight: 1, day_gap: 1, agreed: true,
      answer: n === 0 ? "NO" : "YES", answer_swapped: n === 0 ? "NO" : "YES",
      subjects: [{ story_key: key(`new-${n}`), role: "new_report" }, { story_key: key(`old-${n}`), role: "founder" }],
    }));
    // The setting in force makes all thirty joins; the candidate drops the one join to another event.
    const tallies = (dropped: string | null) => cases.map(one =>
      tallyCase(one, { cluster: () => "", event: story => story === dropped ? "apart" : "joined" }));
    const tune = compareTallies(tallies(null), tallies(key("new-0")), bootstrap);
    expect([tune.get("event_wrong_join_share")!.low, tune.get("event_wrong_join_share")!.high]).toEqual([-1, -1]);
    const decision = decideEventTrial({
      tune, tuneAgainstReference: tune, holdout: tune, weakest: { current: null, candidate: null },
      maxMissedJoinRise: 0.05, tuneDifferentCases: 1, minDifferentCases: 10,
    });
    expect(decision).toMatchObject({ status: "held", reason: "1 of 10 judged tune cases of two events", gain: null });
  });
});

/** Stories whose topic the title names; "flood b" sits 0.87 from "flood a", just under the plain join floor. */
const vectorOf = (text: string) => text.includes("flood b") ? [0.87, Math.sqrt(1 - 0.87 ** 2), 0, 0]
  : text.includes("flood a") ? [1, 0, 0, 0] : text.includes("vote") ? [0, 0, 1, 0] : [0, 0, 0, 1];
const story = (date: string, title: string, copyOf: string | null = null): Story => ({
  story_id: `${date}-${title.replaceAll(" ", "-")}`, date, published_at: null, source_id: "wire", source_name: "Wire",
  title, summary: title, url: `https://example.test/${date}/${title.replaceAll(" ", "-")}`, same_story_as: copyOf,
  ran_earlier: [],
});
const windowStories = (first: number) => {
  const day = (offset: number) => `2026-12-${String(first + offset).padStart(2, "0")}`;
  const fire = story(day(0), "fire crews");
  return [story(day(0), "flood a"), story(day(1), "flood b"), story(day(1), "vote talks"), fire,
    story(day(0), "fire crews return", fire.story_id)];
};

function liveMap(first = 22) {
  const stories = windowStories(first);
  const groups = [[0], [1], [2], [3, 4]].map(members => ({
    group_id: stories[members[0]!]!.story_id, story_ids: members.map(index => stories[index]!.story_id),
    central_story_id: stories[members[0]!]!.story_id, topic_id: -1, probability: 0,
  }));
  // One event per cluster, but flood b joined the flood a event.
  const events = [[0, 1], [2], [3]].map(members => ({
    event_id: `event-${groups[members[0]!]!.group_id}`, topic_id: -1,
    group_ids: members.map(index => groups[index]!.group_id), central_group_id: groups[members[0]!]!.group_id,
    story_ids: members.flatMap(index => groups[index]!.story_ids), source_count: 1, first_published_at: null,
    last_published_at: null, digest: null,
  }));
  return TopicMapSchema.parse({
    version: TRACK_TOPICS_VERSION, window: { from: "2026-12-13", to: "2026-12-26" }, generated_at: "2026-12-26T23:40:00Z",
    recipe: { encoder_model: "m", encoder_revision: "r", preset_sha256: "a".repeat(64), topic_prefix: "",
      event_prefix: "", settings_version: "2026-12-25" },
    generation: null, fit_reason: null, fitted_on: "2026-12-20", refit_due: false, briefing: null, topics: [],
    story_groups: groups, events, stories,
    metrics: { stories: 5, story_groups: 4, topics: 0, events: 3, multi_report_events: 1, outlier_share: 1,
      largest_topic_share: 0, keyword_diversity: 0, silhouette: null, dbcv: null, coherence_cv: null,
      near_copy_pairs: 0, related_pairs: 0, skipped_stories: 0, new_story_groups: 0, new_unassigned_share: null },
    quality: [], sweep: [], stages: [],
  });
}

/** How this run linked flood b, the only new cluster it compared with an event. */
function liveDecisions(first = 22): TreeDecision[] {
  const [floodA, floodB] = windowStories(first);
  return [{
    cluster_id: floodB!.story_id, joined: true,
    candidate: {
      event_id: `event-${floodA!.story_id}`, founder_cluster_id: floodA!.story_id, clusters: 1, similarity: 0.87,
      founder_similarity: 0.87, recent_passed: 1, recent_members: 1, shared_names: 0,
      last_report_at: "2026-12-22T00:00:00Z", rank: 1, margin: 0.87, features: [],
      members: [{ cluster_id: floodA!.story_id, story_id: floodA!.story_id, day: floodA!.date }],
    },
  }];
}

test("a window still being published is not replayed", async () => {
  const early = await night("2026-12-14", { cases: [], verdicts: [], trials: [] });
  expect(new Set(early.cases.map(row => row.window))).toEqual(new Set(["live", "tune"]));
  expect(early.trials).toEqual([]);
});

test("a replay joins by the kept facts' names and counts only answers about its own stories", async () => {
  const [floodA, floodB] = windowStories(10);
  const named = (held: Story) => ({
    story_key: held.story_id, who: ["Asha Rao", "Delta Dam"], whom: [], where: [],
    entities: [{ text: "Asha Rao", label: "PERSON" }, { text: "Delta Dam", label: "FAC" }],
  }) as unknown as KeptStoryFacts;
  const fact_names: StoryNameRule = { name_labels: ["PERSON", "FAC"], name_words: 8, name_fields: ["who"] };
  const asked = (case_id: string, subjects: Story[]) => ({
    case_id, task: "event_join", window: "tune", planted_expected: null, features: [], day_gap: 1,
    sampling_probability: 1, subject_ids: subjects.map((held, at) =>
      ({ story_key: storyKey(held), role: at === 0 ? "new_report" : "founder" })),
  }) as unknown as TopicTreeCasesRow;
  const cases = [asked("own", [floodB!, floodA!]), asked("moved", [story("2026-12-01", "old"), floodA!])];
  const answers = new Map(cases.map(row => [row.case_id,
    { answer: "YES", answer_swapped: "YES", readings_agree: true } as TopicTreeVerdictsRow]));
  const freeze = (facts: KeptStoryFacts[]) => freezeReplaySet({
    window: "tune", days: judged.tune, readStories: async () => windowStories(10),
    encode: async texts => texts.map(vectorOf), prefixes: { topic: "", event: "" }, cases, answers, facts,
  });
  const joins = async (facts: KeptStoryFacts[]) => {
    const tree = labelsOfTree(await replayTreeSetting(await freeze(facts), { ...settings, fact_names }));
    return tree.event(storyKey(floodA!)) === tree.event(storyKey(floodB!));
  };
  expect((await freeze([])).answered.map(held => held.judged.case_id)).toEqual(["own"]);
  expect(await joins([])).toBe(false);
  expect(await joins([named(floodA!), named(floodB!)])).toBe(true);
});

test("a run's merge, split and proposal questions score only whether each was right", async () => {
  const [floodA, floodB, vote, fire] = windowStories(22);
  const ref = (held: Story) => ({ cluster_id: held.story_id, story_id: held.story_id, day: held.date });
  const revision = (kind: "merge" | "split" | "proposal", moved: Story, kept: Story) => ({
    kind, event_id: "kept", other_event_id: `other-${kind}`, cluster_ids: [moved.story_id], reverses_merge: false,
    report: ref(moved), members: [ref(kept)],
  });
  const strata = await listRevisionStrata(
    [revision("merge", floodB!, floodA!), revision("split", vote!, floodA!), revision("proposal", fire!, floodA!)],
    async days => windowStories(22).filter(held => days.includes(held.date)));
  const rows = drawTreeCases({
    strata, quotas: liveQuotas(registry, judged, 0), window: "live", date: "2026-12-27", runId: "2026-12-27-1",
    exclude: new Set(),
  });
  // A join already asked of the same two reports does not stand in for the proposal.
  const subjects = [{ story: fire!, role: "new_report" as const, story_cluster_id: fire!.story_id, event_id: null },
    { story: floodA!, role: "founder" as const, story_cluster_id: floodA!.story_id, event_id: null }];
  expect(drawTreeCases({
    strata, quotas: liveQuotas(registry, judged, 0), window: "live", date: "2026-12-27", runId: "2026-12-27-1",
    exclude: new Set([treeCaseId({ task: "event_join", subjects, features: [] })]),
  })).toHaveLength(rows.length);
  // The judge says the absorbed report belongs, the split one did not, and the proposed pair is one happening.
  const answers = new Map(rows.map(row => {
    const answer = row.features.some(feature => feature.name === "revision_split") ? "NO" : "YES";
    return [row.case_id, { case_id: row.case_id, answer, answer_swapped: answer, readings_agree: true } as never];
  }));
  const answered = listAnsweredCases(rows, answers, "live");
  const tallies = answered.map(held => tallyCase(held.judged, labelsOfRow(held.row)));
  expect(tallies.flatMap(tally => Object.keys(tally)).sort()).toEqual(["event_merge", "event_proposal", "event_split"]);
  expect(measureWithIntervals(tallies, bootstrap).map(value => [value.metric_id, value.numerator, value.denominator]))
    .toEqual([["event_merge_precision", 1, 1], ["event_split_precision", 1, 1], ["event_merge_proposal_precision", 1, 1]]);
  expect(listConfirmedMerges(answered)).toEqual([["other-proposal", "kept"]]);
});

test("each other story cluster of a live event is checked against its earliest report, scoring only that", async () => {
  const [floodA, floodB] = windowStories(22);
  const tree = await viewRunTree({
    map: liveMap(), decisions: [], relations: [], encode: async texts => texts.map(vectorOf), eventPrefix: "",
    readDays: async days => windowStories(22).filter(held => days.includes(held.date)),
  });
  const rows = drawTreeCases({
    strata: listMemberStrata(tree), quotas: liveQuotas(registry, judged, 0), window: "live", date: "2026-12-27",
    runId: "2026-12-27-1",
    // The join that put flood b in the event was asked of the same two reports.
    exclude: new Set([treeCaseId({ task: "event_join", features: [], subjects: [
      { story: floodB!, role: "new_report", story_cluster_id: floodB!.story_id, event_id: null },
      { story: floodA!, role: "founder", story_cluster_id: floodA!.story_id, event_id: null }] })]),
  });
  expect(rows.map(row => row.subject_ids.map(subject => [subject.role, subject.story_key])))
    .toEqual([[["new_report", key(floodB!.url)], ["founder", key(floodA!.url)]]]);
  const answers = new Map(rows.map(row =>
    [row.case_id, { case_id: row.case_id, answer: "NO", answer_swapped: "NO", readings_agree: true } as never]));
  const tallies = listAnsweredCases(rows, answers, "live").map(held => tallyCase(held.judged, labelsOfRow(held.row)));
  expect(measureWithIntervals(tallies, bootstrap).map(value => [value.metric_id, value.numerator, value.denominator]))
    .toEqual([["event_member_wrong_join_share", 1, 1]]);
});

test("joins made by placement runs are asked beside the run's own, each cluster once, on the map's events", async () => {
  const scratch = join(root, `backend/var/track-topics/test-carried-${randomUUID()}`);
  const [floodA, floodB] = windowStories(22);
  // The placement run linked flood b to an event a later run merged into the flood a event.
  const [decision] = liveDecisions();
  const carried = { ...decision!, candidate: { ...decision!.candidate!, event_id: "event-merged-since" } };
  const link: TreeRelation = { kind: "related", weight: 0.5, ends: [floodB!, floodA!].map(held =>
    ({ cluster_id: held.story_id, story_id: held.story_id, day: held.date })) };
  try {
    await mkdir(scratch, { recursive: true });
    await writeTreeDecisions(scratch, { joins: [carried], links: [link] });
    // A placement run made before links were carried uploaded its joins alone, without their measures.
    const { features: _features, ...unmeasured } = carried.candidate!;
    await writeFile(join(scratch, "before.json"), JSON.stringify([
      { ...carried, cluster_id: "news-before", candidate: unmeasured },
    ]));
    const own: TreeDecisions = {
      joins: [
        { cluster_id: floodB!.story_id, joined: false, candidate: null },
        { cluster_id: "news-own", joined: false, candidate: null },
      ],
      links: [link],
    };
    const merged = mergeTreeDecisions(await readCarriedDecisions(
      [join(scratch, TREE_DECISIONS_FILE), join(scratch, "before.json"), join(scratch, "absent.json")]), own);
    expect(merged.joins.map(held => [held.cluster_id, held.joined]))
      .toEqual([[floodB!.story_id, true], ["news-before", true], ["news-own", false]]);
    expect(merged.links).toEqual([link]);

    const tree = await viewRunTree({
      map: liveMap(), decisions: merged.joins, relations: merged.links, readDays: async () => [],
      encode: async texts => texts.map(() => [1, 0]), eventPrefix: "",
    });
    expect(tree.decisions.map(held => held.group_id)).toEqual([floodB!.story_id]);
    expect(tree.eventOfGroup.get(floodA!.story_id)).toBe(`event-${floodA!.story_id}`);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

test("a topic's repeated odd-one-out draws are asked once, and another topic makes up the quota", () => {
  const question = (names: readonly string[]): CaseCandidate => ({
    task: "odd_event", features: [], day_gap: 0,
    subjects: names.map((name, index) => ({
      story: story("2026-12-26", name), role: index === 0 ? "intruder" : "member",
      story_cluster_id: name, event_id: name,
    })),
  });
  // Beside a topic with few events, a topic of exactly five draws the same members and intruder again.
  const repeated = question(["x", "a", "b", "c", "d", "e"]);
  const strata = [{ pool: "odd_event", name: "odd_event", size: 3, units: [
    { key: "narrow", build: () => [repeated, repeated, repeated] },
    { key: "wide", build: () => ["f", "g", "h"].map(intruder => question([intruder, "i", "j", "k", "l", "m"])) },
  ] }];
  const rows = drawTreeCases({
    strata, quotas: [{ pool: "odd_event", name: "odd_event", quota: 4 }], window: "live", date: "2026-12-27",
    runId: "2026-12-27-1", exclude: new Set(),
  });
  expect(rows).toHaveLength(4);
  expect(new Set(rows.map(row => row.case_id)).size).toBe(4);
});

test("each event asks one stated answer and one why or how, its own reports shown first", () => {
  const stories = ["a", "b", "c"].map(id => ({ ...story("2026-12-26", id), story_id: id }));
  const map = {
    stories,
    story_groups: [{ group_id: "g", story_ids: ["a", "b", "c"], central_story_id: "a", topic_id: -1, probability: 1 }],
    events: [{
      event_id: "e", story_ids: ["a", "b", "c"],
      explanation: { why: "A storm", how: null, report_story_ids: ["b"], reasons: [] },
    }],
  } as unknown as TopicMap;
  // "gone" left the window, so the value only it states cannot be shown to the judge.
  const records = [{ event_id: "e", who: [{ value: "Anita Desai", story_ids: ["c"] }],
    what: [{ value: "resign", story_ids: ["gone"] }], whom: [], where: [], when: [] }];
  const rows = drawTreeCases({
    strata: listFactStrata(records, map, "2026-12-27"), quotas: liveQuotas(registry, judged, 0), window: "live",
    date: "2026-12-27", runId: "2026-12-27-1", exclude: new Set(),
  });
  expect(rows.map(row => [row.task, row.claim, row.subject_ids.map(subject => subject.story_cluster_id),
    row.features]).sort()).toEqual([
    ["fact_check", "Who: Anita Desai", ["g", "g", "g"], [{ name: "explanation", value: 0 }]],
    ["fact_check", "Why: A storm", ["g", "g", "g"], [{ name: "explanation", value: 1 }]],
  ]);
  const first = (claim: string) => rows.find(row => row.claim === claim)!.subject_ids[0]!.story_key;
  expect([first("Who: Anita Desai"), first("Why: A storm")])
    .toEqual([deriveUrlKey(stories[2]!.url), deriveUrlKey(stories[1]!.url)]);
});

test("a name is tested on a held-out headline of its topic and one of the nearest topic's", () => {
  // At one half, c1, c2 and c5 are read by the namer; c3, c4 and c6 are held out.
  const group = (id: string, topic_id: number) =>
    ({ group_id: id, story_ids: [id], central_story_id: id, topic_id, probability: 1 });
  const topic = (topic_id: number, label_check: "passed" | "unsupported_word", centroid: number[]) =>
    ({ topic_id, topic_key: `t-${topic_id}`, label: `Name ${topic_id}`, label_check, centroid, central_story_ids: [] });
  const map = {
    stories: ["c1", "c2", "c3", "c4", "c5", "c6"].map(id => ({ ...story("2026-12-26", id), story_id: id })),
    story_groups: [group("c1", 0), group("c3", 0), group("c2", 1), group("c4", 1), group("c5", 2), group("c6", 2)],
    topics: [topic(0, "passed", [1, 0]), topic(1, "passed", [0.9, 0.1]), topic(2, "unsupported_word", [0, 1])],
    events: [],
  } as unknown as TopicMap;
  const rows = drawTreeCases({
    strata: listNameStrata(map, "2026-12-27", 0.5),
    quotas: [{ pool: "name", name: "name", quota: 10 }, { pool: "foil", name: "foil", quota: 10 }],
    window: "live", date: "2026-12-27", runId: "2026-12-27-1", exclude: new Set(),
  });
  // Name 2 did not pass, so nothing tests it.
  expect(rows.map(row => [row.topic_name, row.subject_ids[0]!.role, row.subject_ids[0]!.story_cluster_id]).sort())
    .toEqual([["Name 0", "foil", "c4"], ["Name 0", "held_out", "c3"], ["Name 1", "foil", "c3"],
      ["Name 1", "held_out", "c4"]]);
});

test("a day holding cases filed before and after the topic name and claim columns reads them all", async () => {
  const scratch = join(root, `backend/var/track-topics/test-cases-${randomUUID()}`);
  try {
    for (const path of ["config/ledgers.json", "config/idhazh.json"]) {
      await mkdir(dirname(join(scratch, path)), { recursive: true });
      await copyFile(join(root, path), join(scratch, path));
    }
    const report = (role: "first" | "second" | "held_out") =>
      ({ story_key: key(role), day: "2026-12-26", role, story_cluster_id: null, event_id: null });
    const row = { date: "2026-12-26", features: [], day_gap: 0, sampling_probability: 0.5, planted_expected: null,
      window: "live" as const };
    const filing = { root: scratch, outputRoot: join(scratch, "state"), ledger: "topic-tree-cases" as const, attempt: 1,
      revision: "a".repeat(40) };
    await persistRunRows({ ...filing, contract: TopicTreeCasesRowReadContracts[2]!, rows: [{ ...row,
      version: "2026-12-27", run_id: "2026-12-26-1", case_id: "pair-1", task: "same_occurrence" as const,
      subject_ids: [report("first"), report("second")] }] });
    await persistRunRows({ ...filing, contract: TopicTreeCasesRowReadContracts[1]!, rows: [{ ...row,
      version: "2026-12-28", run_id: "2026-12-26-2", case_id: "name-1", task: "name_coverage" as const,
      subject_ids: [report("held_out")], topic_name: "River Flooding" }] });
    await persistRunRows({ ...filing, contract: TopicTreeCasesRowContract, rows: [TopicTreeCasesRowContract.schema.parse(
      { ...row, run_id: "2026-12-26-3", case_id: "fact-1", task: "fact_check", subject_ids: [report("held_out")],
        claim: "Who: Anita Desai" })] });
    const { cases } = await readTreeHistory(scratch, "2026-12-26", 0);
    expect(cases.map(held => [held.case_id, held.topic_name, held.claim]).sort()).toEqual(
      [["fact-1", null, "Who: Anita Desai"], ["name-1", "River Flooding", null], ["pair-1", null, null]]);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

test("a pilled story is checked under its hot name against other reports, and asked once", () => {
  const group = (id: string, topic_id: number) =>
    ({ group_id: id, story_ids: [id], central_story_id: id, topic_id, probability: 1 });
  const stories = ["c1", "c2", "c3", "c4"].map(id => ({ ...story("2026-12-26", id), story_id: id }));
  const event = { event_id: "e-1", group_ids: ["c2"], central_group_id: "c2" };
  const mapOf = (ids: string[]) => ({
    stories, events: [event], story_groups: ids.map(id => group(id, id === "c2" ? -1 : 0)),
    topics: [{ topic_id: 0, topic_key: "t-0", central_story_ids: ["c3"] }],
  } as unknown as TopicMap);
  // The event holds one report, so its pilled story has nothing to be compared with.
  const list = {
    entries: [{ entry_id: "t-0", kind: "topic", name: "Flood Defences" }, { entry_id: "e-1", kind: "event", name: "Talks" }],
    stories: [{ item_id: "c1", date: "2026-12-26", entry_id: "t-0" }, { item_id: "c2", date: "2026-12-26", entry_id: "e-1" }],
  } as unknown as HotStories;
  const exclude = new Set<string>();
  const draw = (ids: string[]) => drawTreeCases({
    strata: listPillStrata(list, mapOf(ids)), quotas: [{ pool: "pill", name: "pill", quota: 10 }], window: "live",
    date: "2026-12-27", runId: "2026-12-27-1", exclude,
  });
  const rows = draw(["c1", "c2", "c3"]);
  expect(rows.map(row => [row.task, row.topic_name,
    row.subject_ids.map(subject => [subject.role, subject.story_cluster_id])]))
    .toEqual([["pill_check", "Flood Defences", [["new_report", "c1"], ["member", "c3"]]]]);
  expect(draw(["c1", "c2", "c3", "c4"])).toEqual([]);
});

test("a pilled story of a hot event no topic holds is checked against its other story clusters", () => {
  const group = (id: string) => ({ group_id: id, story_ids: [id], central_story_id: id, topic_id: -1, probability: 1 });
  const map = {
    stories: ["u1", "u2"].map(id => ({ ...story("2026-12-26", id), story_id: id })),
    events: [{ event_id: "e-2", group_ids: ["u1", "u2"], central_group_id: "u1" }],
    story_groups: ["u1", "u2"].map(group), topics: [],
  } as unknown as TopicMap;
  const list = {
    entries: [{ entry_id: "e-2", kind: "event", name: "Dam bursts near Alba" }],
    stories: [{ item_id: "u1", date: "2026-12-26", entry_id: "e-2" }],
  } as unknown as HotStories;
  const rows = drawTreeCases({
    strata: listPillStrata(list, map), quotas: [{ pool: "pill", name: "pill", quota: 10 }], window: "live",
    date: "2026-12-27", runId: "2026-12-27-1", exclude: new Set(),
  });
  expect(rows.map(row => [row.topic_name, row.subject_ids.map(subject => [subject.role, subject.story_cluster_id])]))
    .toEqual([["Dam bursts near Alba", [["new_report", "u1"], ["member", "u2"]]]]);
});

test("trials filed before the gain read as improvement are still read, and their adopted setting applies", async () => {
  const scratch = join(root, `backend/var/track-topics/test-trials-${randomUUID()}`);
  try {
    for (const path of ["config/ledgers.json", "config/idhazh.json", "config/topic-quality.json",
      "config/topic-story-facts.json"]) {
      await mkdir(dirname(join(scratch, path)), { recursive: true });
      await copyFile(join(root, path), join(scratch, path));
    }
    const row = (run_id: string, status: "active" | "tried", link: number) => TreeSettingTrialsRowContract.schema.parse({
      date: "2026-12-26", run_id, trial_id: randomUUID(), level: "event", setting_digest: key(run_id),
      setting: encodeTreeSetting({ events: { link_similarity: link, anchored_similarity: 0.85 } }),
      gain: null, gain_low: null, gain_high: null, status, reason: status,
    });
    const filing = { root: scratch, outputRoot: join(scratch, "state"), ledger: "tree-setting-trials" as const,
      attempt: 1, revision: "a".repeat(40) };
    await persistRunRows({ ...filing, contract: TreeSettingTrialsRowReadContracts[1]!,
      rows: [{ ...row("2026-12-26-1", "active", 0.9), version: "2026-12-27" }] });
    await persistRunRows({ ...filing, contract: TreeSettingTrialsRowContract, rows: [row("2026-12-26-2", "tried", 0.92)] });
    const { trials } = await readTreeHistory(scratch, "2026-12-26", 0);
    expect(trials.map(held => held.status).sort()).toEqual(["active", "tried"]);
    expect((await readSettingsInForce(scratch, settings, "2026-12-26")).events.link_similarity).toBe(0.9);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

test("a second model family audits the judge's answers, and a judge of its own family is skipped", async () => {
  const scratch = join(root, `backend/var/track-topics/test-audit-${randomUUID()}`);
  try {
    const judge = JSON.parse(await readFile(join(root, "config/judges/content-similarity-judge.json"), "utf8"));
    for (const path of ["config/judges/content-similarity-judge.json", `config/${judge.models_file}`,
      "config/llama-serving.json", "config/idhazh.json",
      ...Object.values<string>(judge.tree_cases.prompt_files).map(prompt => `config/${prompt}`)]) {
      await mkdir(dirname(join(scratch, path)), { recursive: true });
      await copyFile(join(root, path), join(scratch, path));
    }
    const items = ["Ferry resumes", "Ferry back in service"].map(title =>
      ({ source_url: `https://example.test/${title.replaceAll(" ", "-")}`, title, summary: title }));
    await mkdir(join(scratch, "frontend/public/digest/2026/12/26"), { recursive: true });
    await writeFile(join(scratch, "frontend/public/digest/2026/12/26/digest.json"),
      JSON.stringify({ date: "2026-12-26", items }));
    const subjects = items.map((item, index) => ({ story_key: key(item.source_url), day: "2026-12-26",
      role: index === 0 ? "first" : "second", story_cluster_id: null, event_id: null }));
    const row = { version: "2026-12-27", date: "2026-12-26", run_id: "2026-12-26-1", case_id: "pair-1",
      task: "same_occurrence", subject_ids: subjects, features: [], day_gap: 0, sampling_probability: 0.5,
      planted_expected: null, window: "live" };
    const known = planted[0]!;
    const verdict = (case_id: string, answer: string) => ({ version: "2026-12-27", date: "2026-12-26",
      run_id: "2026-12-26-2", case_id, judge_model: "judge-a", prompt_digest: key("prompt"), answer,
      answer_swapped: answer, readings_agree: true, decode_seconds: 1 });
    const history = { trials: [], cases: [row, { ...row, case_id: known.case_id, task: known.task, subject_ids: [],
      sampling_probability: 1, planted_expected: known.expected }],
    verdicts: [verdict("pair-1", "YES"), verdict(known.case_id, known.expected)] } as never;
    const asked: string[] = [];
    const audit = (arch: string, verdict: string, held = history, scorer: JoinScorer | null = null) => auditJudgedCases({
      root: scratch, judged, date: "2026-12-28", history: held, signal: new AbortController().signal, scorer,
      auditor: { model_id: "auditor", arch, generate: async input => {
        asked.push(input.user);
        return JSON.stringify({ verdict });
      } },
    });
    const judgeArch: string = JSON.parse(await readFile(join(root, `config/${judge.models_file}`), "utf8")).summarizer.arch;
    const otherArch = judgeArch.startsWith("qwen") ? "gemma4" : "qwen35";
    const first = await audit(otherArch, "NO");
    expect(first).toMatchObject({ values: [{ metric_id: "judge_audit_agreement", numerator: 0, denominator: 1 }],
      fingerprint: "judge-a audited by auditor" });
    expect(asked).toHaveLength(2);
    expect(asked[0]).toContain("Ferry resumes");
    expect((await audit(otherArch, "YES"))!.values[0]).toMatchObject({ numerator: 1, denominator: 1 });
    expect(await audit(judgeArch, "YES")).toBeNull();

    // Only a join the scorer in force made is audited: another version's gave its pair another probability.
    const scorer: JoinScorer = { features: ["similarity"], means: [0], scales: [1], weights: [40], intercept: -30, cut: 0.5 };
    const join_ = (case_id: string, probability: number) => ({ ...row, case_id, task: "event_join",
      subject_ids: [{ ...subjects[0]!, role: "new_report" }, { ...subjects[1]!, role: "founder" }],
      features: [{ name: "joined", value: 1 }, { name: "similarity", value: 0.8 },
        { name: "join_probability", value: probability }] });
    const made = scoreEventJoin(scorer, readJoinFeatures(new Map([["similarity", 0.8]])));
    const joins = { trials: [], verdicts: [], cases: [join_("join-now", made), join_("join-before", 0.6)] } as never;
    expect((await audit(otherArch, "YES", joins, scorer))!.values)
      .toEqual([{ metric_id: "event_join_audit_precision", numerator: 1, denominator: 1 }]);
    expect(await audit(otherArch, "YES", joins)).toBeNull();
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

test("an answer counts only while its task's question is the one now asked", () => {
  const case_ = (case_id: string, task: string, planted_expected: string | null = null) =>
    ({ case_id, task, planted_expected }) as TopicTreeCasesRow;
  const cases = [case_("planted-join", "event_join", "YES"), case_("planted-pair", "same_occurrence", "YES"),
    case_("old-join", "event_join"), case_("new-join", "event_join"), case_("old-pair", "same_occurrence")];
  const verdict = (run: number, case_id: string, question: string) => ({
    date: `2026-12-2${run}`, run_id: `2026-12-2${run}-1`, case_id, prompt_digest: key(question),
    answer: "YES", answer_swapped: "YES",
  }) as TopicTreeVerdictsRow;
  const answers = resolveVerdicts(cases, [
    verdict(6, "planted-join", "join v1"), verdict(6, "planted-pair", "pair"), verdict(6, "old-join", "join v1"),
    verdict(6, "old-pair", "pair"), verdict(7, "planted-join", "join v2"), verdict(7, "new-join", "join v2"),
  ]);
  expect([...answers.keys()].sort()).toEqual(["new-join", "old-pair"]);
});

const firstDay = (window: { from: string }) => Number(window.from.slice(8));
const published = [...windowStories(firstDay(judged.tune)), ...windowStories(firstDay(judged.holdout))];

function night(date: string, history: TreeJudgingInput["history"], changed: Partial<TreeJudgingInput> = {}) {
  return runTreeJudging({
    map: liveMap(), decisions: liveDecisions(), relations: [], settings, judged, scorerSettings, audit: null,
    pastRows: [], registry, planted, history, date, runId: `${date}-1`, hotList: null,
    signal: new AbortController().signal, encode: async texts => texts.map(vectorOf),
    readStories: async ({ from, to }) => published.filter(held => held.date >= from && held.date <= to),
    ...changed,
  });
}

/** No frozen draw takes a join, so only the trial asks the pair its candidate tree joins differently. */
const trialJoinsOnly = {
  judged: { ...judged, frozen_nightly: { ...judged.frozen_nightly, tune_joins: 0, holdout_joins: 0 } },
};
const trialJoins = (rows: readonly TopicTreeCasesRow[]) =>
  rows.filter(row => row.task === "event_join" && row.window !== "live" && row.planted_expected === null);
const measuresOf = (row: TopicTreeCasesRow) => new Map(row.features.map(({ name, value }) => [name, value]));

test("a trial's join questions carry the measures their answers are fitted and gated on", async () => {
  const first = await night("2026-12-26", { cases: [], verdicts: [], trials: [] }, trialJoinsOnly);
  const asked = trialJoins(first.cases);
  expect(asked.map(row => row.window).sort()).toEqual(["holdout", "tune"]);
  for (const row of asked) {
    // The candidate joins what the rule in force refuses, 0.87 being under its 0.88.
    expect([measuresOf(row).get("joined"), measuresOf(row).get("rule_passes")]).toEqual([0, 0]);
    expect(measuresOf(row).get("founder_similarity")).toBeCloseTo(0.87, 6);
  }
  const verdicts = first.cases.map(row => ({
    version: "2026-12-27", date: "2026-12-26", run_id: "2026-12-26-2", case_id: row.case_id, judge_model: "judge-a",
    prompt_digest: key("prompt"), answer: row.planted_expected ?? "YES", answer_swapped: row.planted_expected ?? "YES",
    readings_agree: true, decode_seconds: 1,
  }));
  const { holdout } = listScorerExamples(
    { cases: first.cases, answers: resolveVerdicts(first.cases, verdicts), trials: first.trials },
    scorerSettings, judged.holdout);
  expect(holdout.map(one => one.judged.case_id))
    .toEqual(asked.filter(row => row.window === "holdout").map(row => row.case_id));
});

test("a join asked without the linker's measures is asked again with them", async () => {
  const first = await night("2026-12-26", { cases: [], verdicts: [], trials: [] }, trialJoinsOnly);
  const pair = trialJoins(first.cases).find(row => row.window === "tune")!;
  const bare = { ...pair, features: [{ name: "joined", value: 0 }] };
  const later = await night("2026-12-27", { cases: [bare], verdicts: [], trials: [] }, trialJoinsOnly);
  expect(measuresOf(later.cases.find(row => row.case_id === pair.case_id)!).has("rule_passes")).toBe(true);

  // So is one the live draw asks that way in the same run, which files only the measured question.
  const tune = firstDay(judged.tune);
  const sameRun = await night("2026-12-26", { cases: [], verdicts: [], trials: [] },
    { ...trialJoinsOnly, map: liveMap(tune), decisions: liveDecisions(tune) });
  expect(sameRun.cases.filter(row => row.case_id === pair.case_id)
    .map(row => [row.window, measuresOf(row).has("rule_passes")])).toEqual([["tune", true]]);
});

test("a candidate over the missed-join ceiling is held, however little more it misses than the setting in force", async () => {
  // Raising the plain floor to 0.887 drops the flood join, which the judge refuses. The setting in force already
  // misses the vote recount, which the judge wants joined, so only the reference floors show the loss.
  const recounts = [judged.tune, judged.holdout].map(window => story(window.to, "vote recount"));
  const recount = new Set(recounts.map(held => key(held.url)));
  const run = (reference: number) => ({
    settings: { ...settings, events: { ...settings.events, link_similarity: 0.867 } },
    judged: { ...judged, missed_join_ceiling: { ...judged.missed_join_ceiling,
      reference_floors: { ...judged.missed_join_ceiling.reference_floors, link_similarity: reference } } },
    encode: async (texts: readonly string[]) => texts.map(text =>
      text.includes("vote recount") ? [0, 0, 0.865, Math.sqrt(1 - 0.865 ** 2)] : vectorOf(text)),
    readStories: async ({ from, to }: { from: string; to: string }) =>
      [...published, ...recounts].filter(held => held.date >= from && held.date <= to),
  });
  const raise = encodeTreeSetting({ events: { link_similarity: 0.887, anchored_similarity: 0.85, founder_floor: 0.75 } });
  const earlier = listEventCandidates(run(0.86).settings, judged.join_trial_step)
    .filter(candidate => encodeTreeSetting(candidate) !== raise).map(candidate => TreeSettingTrialsRowContract.schema.parse({
      date: "2026-12-25", run_id: "2026-12-25-1", trial_id: randomUUID(), level: "event",
      setting: encodeTreeSetting(candidate), gain: null, gain_low: null, gain_high: null, status: "held", reason: "held",
      setting_digest: digestTreeSetting(liveMap().recipe, applyTreeSetting(run(0.86).settings, candidate)),
    }));
  const first = await night("2026-12-26", { cases: [], verdicts: [], trials: earlier }, run(0.86));
  expect(first.trials.map(row => [row.status, row.setting])).toEqual([["tried", raise]]);
  const answer = (row: TopicTreeCasesRow) => row.planted_expected
    ?? (row.task === "block_grouping" ? null : row.subject_ids.some(one => recount.has(one.story_key)) ? "YES" : "NO");
  const verdicts = first.cases.map(row => ({
    version: "2026-12-27", date: "2026-12-26", run_id: "2026-12-26-2", case_id: row.case_id, judge_model: "judge-a",
    prompt_digest: key("prompt"), answer: answer(row), answer_swapped: answer(row),
    readings_agree: answer(row) !== null, decode_seconds: 1,
  }));
  const history = { cases: first.cases, verdicts, trials: [...earlier, ...first.trials] };
  const held = await night("2026-12-27", history, run(0.86));
  expect(held.trials).toMatchObject([{ status: "held", reason: expect.stringContaining("over the ceiling") }]);
  // Reference floors that miss the recount as well leave the raise free to be adopted.
  expect((await night("2026-12-27", history, run(0.867))).trials).toMatchObject([{ status: "active" }]);
});

test("a trial that joins fewer different events is filed, judged and adopted, then carried", async () => {
  // The rule in force joins flood b, 0.87 from flood a, and the step raising the plain floor to 0.88 refuses it.
  const changed = { settings: { ...settings, events: { ...settings.events, link_similarity: 0.86 } } };
  // The looser step before it was held already.
  const looser = listEventCandidates(changed.settings, judged.join_trial_step)[0]!;
  const held = TreeSettingTrialsRowContract.schema.parse({
    date: "2026-12-25", run_id: "2026-12-25-1", trial_id: randomUUID(), level: "event",
    setting: encodeTreeSetting(looser), gain: null, gain_low: null, gain_high: null, status: "held", reason: "held",
    setting_digest: digestTreeSetting(liveMap().recipe, applyTreeSetting(changed.settings, looser)),
  });
  const first = await night("2026-12-26", { cases: [], verdicts: [], trials: [held] }, changed);
  expect(first.trials.map(row => [row.status, row.setting]))
    .toEqual([["tried", '{"events":{"anchored_similarity":0.85,"founder_floor":0.75,"link_similarity":0.88}}']]);
  expect(first.cases.filter(row => row.planted_expected !== null)).toHaveLength(planted.length);
  expect(new Set(first.cases.map(row => row.window))).toEqual(new Set(["live", "tune", "holdout"]));
  // The live join is asked from what the run's linker weighed, not from a replay.
  expect(first.cases.find(row => row.window === "live" && row.task === "event_join")!.features)
    .toEqual(expect.arrayContaining([{ name: "founder_similarity", value: 0.87 }]));
  for (const row of first.cases) expect(row.sampling_probability).toBeGreaterThan(0);

  const unanswered = (row: TopicTreeCasesRow) => row.planted_expected === null && row.task === "block_grouping";
  const answer = (row: TopicTreeCasesRow) => unanswered(row) ? null : row.planted_expected ?? "NO";
  const verdicts = first.cases.map(row => ({
    version: "2026-12-27", date: "2026-12-26", run_id: "2026-12-26-2", case_id: row.case_id, judge_model: "judge-a",
    prompt_digest: key("prompt"), answer: answer(row), answer_swapped: answer(row),
    readings_agree: !unanswered(row), decode_seconds: 1,
  }));
  const trials = [held, ...first.trials];
  // Short of two judged joins to another event, the trial waits, and once it expires is held.
  const short = { ...changed, judged: { ...judged, min_different_event_cases: 2 } };
  expect((await night("2026-12-27", { cases: first.cases, verdicts, trials }, short)).trials).toEqual([]);
  expect((await night("2027-01-10", { cases: first.cases, verdicts, trials }, short)).trials)
    .toMatchObject([{ status: "held", reason: "expired with 1 of 2 judged tune cases of two events", gain: null }]);
  const second = await night("2026-12-27", { cases: first.cases, verdicts, trials }, changed);
  expect(second.trials).toMatchObject([{ status: "active", trial_id: first.trials[0]!.trial_id }]);
  expect(second.trials[0]!.gain).toBeGreaterThan(0);
  expect(second.cases.map(row => row.case_id)).not.toContain(first.cases.find(row => row.task === "event_join")!.case_id);

  const third = await night("2026-12-28", {
    cases: [...first.cases, ...second.cases], verdicts, trials: [...trials, ...second.trials],
  }, changed);
  expect(third.trials.filter(row => row.status === "active").map(row => [row.reason, row.setting]))
    .toEqual([["carried: the setting in force", second.trials[0]!.setting]]);
  const live = third.metrics.filter(row => row.population === "live");
  expect(live.map(row => row.metric_id)).toContain("event_wrong_join_share");
  expect(new Set(third.metrics.map(row => row.setting_digest))).not.toContain(first.metrics[0]?.setting_digest);
  for (const row of third.metrics) expect(row.judge_fingerprint).toStartWith("judge-a ");
});
