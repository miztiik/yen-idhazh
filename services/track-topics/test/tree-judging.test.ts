/** Draw questions from a tree, score replays on the answers and adopt a trial setting only on evidence. */
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { listPlantedTreeCases, type TopicTreeCasesRow } from "@idhazh/common-contracts";
import { SimilarityCanariesSchema } from "@idhazh/common-contracts/similarity-judge/canaries";
import { decideEventTrial } from "../src/decide-tree-trial";
import { loadQualitySettings } from "../src/declare-quality-settings";
import { loadTrackTopicsSettings } from "../src/declare-topic-settings";
import { TopicMapSchema, TRACK_TOPICS_VERSION, type Story } from "../src/declare-topic-contracts";
import { loadMetricRegistry } from "../src/load-metric-registry";
import { runTreeJudging, type TreeJudgingInput } from "../src/run-tree-judging";
import { compareTallies, measureWithIntervals, tallyCase, type JudgedCase } from "../src/score-reference-groups";

const root = join(import.meta.dir, "../../..");
const settings = await loadTrackTopicsSettings(root);
const registry = await loadMetricRegistry(root);
const committed = (await loadQualitySettings(root)).judged!;
const judged = { ...committed, min_trial_cases: 1, bootstrap: { resamples: 200, confidence: 0.95 } };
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

  test("a trial is adopted only on a sure gain that no veto or holdout contradicts", () => {
    const comparison = (gain: number, low: number, high = gain + 0.05) => ({ current: 0.5, candidate: 0.5 + gain, gain, low, high });
    const decide = (tune: [string, ReturnType<typeof comparison>][], holdoutGain: number, weakest = 0.9) => decideEventTrial({
      tune: new Map(tune), holdout: new Map([["event_b_cubed_f1", comparison(holdoutGain, holdoutGain - 0.1)]]),
      weakest: { current: { low: 0.88, high: 0.91 }, candidate: { low: weakest - 0.02, high: weakest } },
    }).status;
    const better: [string, ReturnType<typeof comparison>] = ["event_b_cubed_f1", comparison(0.1, 0.02)];
    expect(decide([better], 0)).toBe("active");
    expect(decide([["event_b_cubed_f1", comparison(0.1, -0.01)]], 0)).toBe("held");
    expect(decide([better, ["event_ceaf_e_f1", comparison(-0.1, -0.2, -0.01)]], 0)).toBe("held");
    expect(decide([better], -0.01)).toBe("held");
    expect(decide([better], 0, 0.87)).toBe("held");
    // A veto that only might be worse, and a weakest link whose intervals overlap, do not block.
    expect(decide([better, ["event_ceaf_e_f1", comparison(-0.02, -0.1, 0.05)]], 0, 0.89)).toBe("active");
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

function liveMap() {
  const stories = windowStories(22);
  const groups = [[0], [1], [2], [3, 4]].map(members => ({
    group_id: stories[members[0]!]!.story_id, story_ids: members.map(index => stories[index]!.story_id),
    central_story_id: stories[members[0]!]!.story_id, topic_id: -1, probability: 0,
  }));
  return TopicMapSchema.parse({
    version: TRACK_TOPICS_VERSION, window: { from: "2026-12-13", to: "2026-12-26" }, generated_at: "2026-12-26T23:40:00Z",
    recipe: { encoder_model: "m", encoder_revision: "r", preset_sha256: "a".repeat(64), topic_prefix: "",
      event_prefix: "", settings_version: "2026-12-25" },
    generation: null, fit_reason: null, fitted_on: "2026-12-20", refit_due: false, briefing: null, topics: [],
    story_groups: groups, events: [], stories,
    metrics: { stories: 5, story_groups: 4, topics: 0, events: 0, multi_report_events: 0, outlier_share: 1,
      largest_topic_share: 0, keyword_diversity: 0, silhouette: null, dbcv: null, coherence_cv: null,
      near_copy_pairs: 0, related_pairs: 0, skipped_stories: 0, new_story_groups: 0, new_unassigned_share: null },
    quality: [], sweep: [], stages: [],
  });
}

test("a trial is filed, judged and adopted, then carried as the setting in force", async () => {
  const published = [...windowStories(7), ...windowStories(14)];
  const night = (date: string, history: TreeJudgingInput["history"]) => runTreeJudging({
    map: liveMap(), settings, judged, registry, planted, history, date, runId: `${date}-1`,
    encode: async texts => texts.map(vectorOf),
    readStories: async ({ from, to }) => published.filter(held => held.date >= from && held.date <= to),
  });
  const first = await night("2026-12-26", { cases: [], verdicts: [], trials: [] });
  expect(first.trials.map(row => [row.status, row.setting]))
    .toEqual([["tried", '{"events":{"anchored_similarity":0.85,"link_similarity":0.86}}']]);
  expect(first.cases.filter(row => row.planted_expected !== null)).toHaveLength(planted.length);
  expect(new Set(first.cases.map(row => row.window))).toEqual(new Set(["live", "tune", "holdout"]));
  for (const row of first.cases) expect(row.sampling_probability).toBeGreaterThan(0);

  const unanswered = (row: TopicTreeCasesRow) => row.planted_expected === null && row.task === "block_grouping";
  const answer = (row: TopicTreeCasesRow) => unanswered(row) ? null
    : row.planted_expected ?? (row.task === "event_join" ? "YES" : "NO");
  const verdicts = first.cases.map(row => ({
    version: "2026-12-27", date: "2026-12-26", run_id: "2026-12-26-2", case_id: row.case_id, judge_model: "judge-a",
    prompt_digest: key("prompt"), answer: answer(row), answer_swapped: answer(row),
    readings_agree: !unanswered(row), decode_seconds: 1,
  }));
  const second = await night("2026-12-27", { cases: first.cases, verdicts, trials: first.trials });
  expect(second.trials).toMatchObject([{ status: "active", trial_id: first.trials[0]!.trial_id }]);
  expect(second.trials[0]!.gain).toBeGreaterThan(0);
  expect(second.cases.map(row => row.case_id)).not.toContain(first.cases.find(row => row.task === "event_join")!.case_id);

  const third = await night("2026-12-28", {
    cases: [...first.cases, ...second.cases], verdicts, trials: [...first.trials, ...second.trials],
  });
  expect(third.trials.filter(row => row.status === "active").map(row => [row.reason, row.setting]))
    .toEqual([["carried: the setting in force", second.trials[0]!.setting]]);
  const live = third.metrics.filter(row => row.population === "live");
  expect(live.map(row => row.metric_id)).toContain("event_b_cubed_f1");
  expect(new Set(third.metrics.map(row => row.setting_digest))).not.toContain(first.metrics[0]?.setting_digest);
  for (const row of third.metrics) expect(row.judge_fingerprint).toStartWith("judge-a ");
});
