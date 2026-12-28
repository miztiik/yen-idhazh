/** Does a fitted join scorer replace the fixed rule only on evidence, and roll back when a second model disagrees? */
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  TopicMetricsRowContract, TreeSettingTrialsRowContract, type TreeSettingTrialsRow,
} from "@idhazh/common-contracts";
import { boundShare } from "../src/bound-share";
import {
  applyTreeSetting, encodeTreeSetting, listEventCandidates, parseScorer, readScorerInForce, readSettingInForce,
} from "../src/decide-tree-trial";
import {
  loadJoinScorerSettings, SCORER_AUDIT_METRIC, type JoinFeatures, type JoinScorer,
} from "../src/declare-join-scorer";
import { loadTrackTopicsSettings } from "../src/declare-topic-settings";
import { digestTreeSetting } from "../src/digest-tree-setting";
import {
  checkJoinScorer, fitJoinScorer, limitCutStep, listJoinExamples, splitJoinExamples, type JoinExample,
} from "../src/fit-join-scorer";
import { measureJoinFeatures, type ArrivingSide, type EventSide } from "../src/measure-join-features";
import type { AnsweredCase } from "../src/read-judged-cases";
import { createAnchorReader } from "../src/read-stated-anchors";
import { rollBackScorer } from "../src/run-scorer-versions";
import { scoreEventJoin } from "../src/score-event-join";
import type { TreeLabels } from "../src/score-reference-groups";
import { weighNameRarity, weighSharedEntities } from "../src/weigh-shared-entities";

const root = join(import.meta.dir, "../../..");
const committed = await loadJoinScorerSettings(root);
const settings = { ...committed, min_cases: 50, min_holdout_joins: 80 };
const bootstrap = { resamples: 200, confidence: 0.95, seed: "2026-12-27" };

const NO_FEATURES: JoinFeatures = {
  founder_similarity: 0, similarity: 0, member_similarity: 0, term_similarity: 0, shared_entity_weight: 0,
  place_match: 0, time_overlap: 0, publication_gap_hours: 0, silence_ratio: 0, margin: 0,
};
const FLOOR = 0.75;

/** Words decide each judged join; the centroid similarity, which the fixed rule reads, says nothing. */
function examples(count: number, window: JoinExample["window"]): JoinExample[] {
  return Array.from({ length: count }, (_, index) => {
    const same = index % 2 === 0;
    const similarity = 0.8 + ((index * 7) % 20) / 100;
    return {
      judged: {
        case_id: `${window}-${index}`, task: "event_join", weight: 1, day_gap: 1, agreed: true,
        answer: same ? "YES" : "NO", answer_swapped: same ? "YES" : "NO",
        subjects: [{ story_key: `new-${index}`, role: "new_report" }, { story_key: `founder-${index}`, role: "founder" }],
      },
      window, days: ["2026-12-20"], rule_joins: similarity >= 0.88,
      features: {
        ...NO_FEATURES, founder_similarity: 0.9, similarity, term_similarity: (same ? 0.6 : 0.2) + (index % 10) / 50,
      },
    };
  });
}

const fit = examples(100, "tune");
const holdout = examples(100, "holdout");
const fitted = fitJoinScorer(fit, settings, FLOOR) as { scorer: JoinScorer };

/** The holdout window as the reference floors replay it: each new report with its founder when `joins` says so. */
function referenceOf(held: readonly JoinExample[], joins: (one: JoinExample) => boolean): TreeLabels {
  const events = new Map(held.flatMap(one => {
    const [report, founder] = one.judged.subjects.map(subject => subject.story_key);
    return [[report!, joins(one) ? founder! : report!], [founder!, founder!]] as const;
  }));
  return { cluster: story => story, event: story => events.get(story) };
}

describe("a fitted scorer", () => {
  test("is turned on only by enough held-out joins, sure precision, fewer wrong joins and the missed ceiling", () => {
    const { scorer } = fitted;
    expect(scorer.weights[scorer.features.indexOf("term_similarity")]).toBeGreaterThan(0);
    for (const one of holdout) {
      expect(scoreEventJoin(scorer, one.features) >= scorer.cut).toBe(one.judged.answer === "YES");
    }
    const check = (held: JoinExample[], reference = referenceOf(held, one => one.rule_joins)) => checkJoinScorer(
      scorer, held, settings, bootstrap, FLOOR, { reference, maxMissedRise: 0.05, minDifferentCases: 10 });
    expect(check(holdout).passes).toBe(true);

    expect(check(holdout.slice(0, 79))).toEqual({ passes: false, reason: "79 of 80 held-out judged joins" });
    // Too few joins of two events to trust a fall in wrong joins, however sure it looks.
    const rarelyDifferent = holdout.map((one, index) => one.judged.answer !== "NO" || index < 10 ? one
      : { ...one, judged: { ...one.judged, answer: "YES", answer_swapped: "YES" } });
    expect(check(rarelyDifferent))
      .toEqual({ passes: false, reason: "5 of 10 held-out judged joins of two events" });
    // Every join right, but too few joins to be sure of 90%.
    const fewJoins = holdout.map((one, index) => index < 20 || one.judged.answer === "NO" ? one
      : { ...one, features: { ...one.features, term_similarity: 0.1 } });
    expect(check(fewJoins).reason).toStartWith("held-out precision lower bound");
    const ruleRight = holdout.map(one => ({ ...one, rule_joins: one.judged.answer === "YES" }));
    expect(check(ruleRight).reason).toStartWith("not surely fewer wrong joins than the fixed rule");
    // Fewer wrong joins than a rule in force that joins everything or misses every join, but a fifth of the joins to
    // one event missed, where the reference floors miss none.
    const missing = holdout.map((one, index) => ({
      ...one, rule_joins: true,
      features: index % 10 === 0 ? { ...one.features, term_similarity: 0.1 } : one.features,
    }));
    const complete = referenceOf(missing, () => true);
    expect(check(missing, complete).reason).toStartWith("missed joins 20.0%, over the ceiling of 5.0%");
    const drifted = missing.map(one => ({ ...one, rule_joins: one.judged.answer === "NO" }));
    expect(check(drifted, complete).reason).toStartWith("missed joins 20.0%, over the ceiling of 5.0%");
    // Below the founder floor the scorer joins nothing, so the gate measures no precision at all.
    const unfounded = holdout.map(one => ({ ...one, features: { ...one.features, founder_similarity: 0.5 } }));
    expect(check(unfounded).reason).toStartWith("held-out precision lower bound none");
  });

  test("is not fitted on too few joins, or on one answer only, and moves its cut one step a week", () => {
    expect(fitJoinScorer(fit.slice(0, 49), settings, FLOOR).scorer).toBeNull();
    expect(fitJoinScorer(fit.filter(one => one.judged.answer === "YES"), settings, FLOOR).scorer).toBeNull();
    const at = (cut: number) => ({ ...fitted.scorer, cut });
    expect(limitCutStep(at(0.9), at(0.5), 0.05).cut).toBeCloseTo(0.55, 12);
    expect(limitCutStep(at(0.2), at(0.5), 0.05).cut).toBeCloseTo(0.45, 12);
    expect(limitCutStep(at(0.9), null, 0.05).cut).toBe(0.9);
  });

  test("learns only from agreed answers to pairs the linker measured, and never sees the held-out days", () => {
    const answered = (case_id: string, window: AnsweredCase["row"]["window"], day: string, answer: string,
      features: string[], agreed = true) => ({
      row: {
        case_id, window, subject_ids: [{ day }],
        features: features.map(name => ({ name, value: name === "rule_passes" ? 1 : 0.5 })),
      },
      judged: { case_id, task: "event_join", weight: 1, day_gap: 0, agreed, answer, answer_swapped: answer, subjects: [] },
    }) as unknown as AnsweredCase;
    const measured = [...committed.features, "rule_passes"];
    const listed = listJoinExamples([
      answered("live", "live", "2026-12-20", "YES", measured),
      answered("in-holdout-days", "live", "2026-12-15", "NO", measured),
      answered("held-out", "holdout", "2026-12-15", "NO", measured),
      answered("unclear", "tune", "2026-12-11", "UNCLEAR", measured),
      answered("disagreed", "tune", "2026-12-11", "YES", measured, false),
      // A rare-name question was never weighed by the linker, so it has no measures.
      answered("rare", "tune", "2026-12-11", "NO", ["joined", "members"]),
    ], committed.features);
    expect(listed.map(one => one.judged.case_id)).toEqual(["live", "in-holdout-days", "held-out"]);
    const split = splitJoinExamples(listed, { from: "2026-12-14", to: "2026-12-17" });
    expect(split.fit.map(one => one.judged.case_id)).toEqual(["live"]);
    expect(split.holdout.map(one => one.judged.case_id)).toEqual(["held-out"]);
  });

  test("rolls back to the version before it when the audit surely contradicts it", async () => {
    const scorer = (cut: number): JoinScorer => ({ ...fitted.scorer, cut });
    const row = (trial_id: string, date: string, cut: number): TreeSettingTrialsRow => {
      const setting = encodeTreeSetting({ join_scorer: scorer(cut) });
      return TreeSettingTrialsRowContract.schema.parse({
        date, run_id: `${date}-1`, trial_id, level: "event", setting, setting_digest: "a".repeat(64), gain: null,
        gain_low: null, gain_high: null, status: "active", reason: "adopted",
      });
    };
    const first = row("11111111-1111-4111-8111-111111111111", "2026-12-12", 0.6);
    const second = row("22222222-2222-4222-8222-222222222222", "2026-12-19", 0.7);
    const audited = (date: string, numerator: number, denominator: number) => TopicMetricsRowContract.schema.parse({
      date, run_id: `${date}-1`, metric_id: SCORER_AUDIT_METRIC, metric_version: "2026-12-27", level: "event",
      population: "live", numerator, denominator, interval_low: null, interval_high: null,
      setting_digest: "a".repeat(64), judge_fingerprint: "audited by auditor",
    });
    // Two nights of the second version, 12 of 20 joins confirmed.
    const poor = [audited("2026-12-21", 6, 10), audited("2026-12-22", 6, 10)];
    const night = {
      trials: [first, second], pastRows: poor, minSettled: committed.min_audit_joins, date: "2026-12-27",
      runId: "2026-12-27-1", floor: 0.9, confidence: 0.95, adopted: false,
    };
    // One join the auditor disputes, or too few settled over all nights, decides nothing.
    expect(rollBackScorer({ ...night, pastRows: [], audit: { numerator: 0, denominator: 1 } })).toEqual([]);
    expect(rollBackScorer({ ...night, audit: null })).toEqual([]);
    // Only the nights the version was in force count: its adoption night's audit still read the one before.
    expect(rollBackScorer({
      ...night, pastRows: [audited("2026-12-15", 0, 40), audited("2026-12-19", 0, 40), audited("2026-12-21", 27, 30)],
      audit: { numerator: 9, denominator: 10 },
    })).toEqual([]);

    const rows = rollBackScorer({ ...night, audit: { numerator: 6, denominator: 10 } });
    expect(rows.map(one => [one.trial_id, one.status])).toEqual([
      [second.trial_id, "rolled_back"], [first.trial_id, "active"],
    ]);
    expect(rows[0]!.reason).toStartWith("the audit confirmed 18 of 30");
    // A scorer adopted tonight takes over, so nothing older is restored over it.
    expect(rollBackScorer({ ...night, audit: { numerator: 6, denominator: 10 }, adopted: true })
      .map(one => [one.trial_id, one.status])).toEqual([[second.trial_id, "rolled_back"]]);
    const inForce = readScorerInForce([first, second, ...rows])!;
    expect(parseScorer(inForce).cut).toBe(0.6);
    // A join-floor step is never read as a scorer, nor a scorer as a step.
    expect(readSettingInForce([first, second], "event")).toBeNull();
    // The scorer in force is part of the settings digest.
    const track = await loadTrackTopicsSettings(root);
    const recipe = {
      encoder_model: "m", encoder_revision: "r", preset_sha256: "a".repeat(64), topic_prefix: "", event_prefix: "",
      settings_version: "2026-12-27",
    };
    expect(digestTreeSetting(recipe, applyTreeSetting(track, { join_scorer: scorer(0.6) })))
      .not.toBe(digestTreeSetting(recipe, track));
  });
});

test("the judged trials step the founder floor too, and only it while a scorer joins", async () => {
  const committedTrack = await loadTrackTopicsSettings(root);
  const track = {
    ...committedTrack, events: { ...committedTrack.events, link_similarity: 0.88, anchored_similarity: 0.85 },
    tree: { ...committedTrack.tree, founder_floor: FLOOR },
  };
  const steps = listEventCandidates({ ...track, scorer: fitted.scorer }, 0.02);
  const floors = (founder_floor: number) =>
    ({ events: { link_similarity: 0.88, anchored_similarity: 0.85, founder_floor } });
  expect(steps).toEqual([floors(0.73), floors(0.77)]);
  expect(listEventCandidates(track, 0.02)).toHaveLength(6);
  expect(applyTreeSetting(track, steps[1]!).tree.founder_floor).toBe(0.77);
});

test("a share of few weighted cases is bounded by their effective number", () => {
  const cases = (count: number, weight = 1) => Array.from({ length: count }, () => ({ weight, hit: true }));
  expect(boundShare([], 0.95)).toBeNull();
  expect(boundShare(cases(100), 0.95)!.low).toBeCloseTo(100 / (100 + 1.959964 ** 2), 4);
  // One heavy case among light ones counts for little more than itself.
  expect(boundShare([...cases(20, 0.1), ...cases(1, 50)], 0.95)!.effective).toBeLessThan(1.2);
});

test("a cluster's measures read its words, names, places, dates and the event's own rhythm", () => {
  const rarity = weighNameRarity([["acme"], ["acme"], ["acme"], ["zorin"]]);
  // A rarer shared name weighs more than a common one.
  expect(weighSharedEntities([["zorin"], ["acme"]], [["zorin"]], rarity).covered).toBeGreaterThan(0.5);
  const terms = new Map([[1, 1], [2, 1]]);
  const cluster: ArrivingSide = {
    centroid: [1, 0], names: [["acme"]], terms, places: new Set(["india"]), dates: new Set(["--12-20"]),
    first_at: Date.parse("2026-12-24T00:00:00Z"),
  };
  const event: EventSide = {
    sum: [1.2, 1.6], count: 2, names: [["acme"]], terms: new Map([[1, 1]]), places: new Set(["china"]),
    dates: new Set(["2026-12-20"]), last_report_at: Date.parse("2026-12-20T00:00:00Z"), tau_days: 2,
  };
  const features = measureJoinFeatures({
    score: { founder_similarity: 0.9, similarity: 0.6 }, runnerUp: 0.5, cluster, event, rarity,
  });
  expect(features).toMatchObject({
    founder_similarity: 0.9, similarity: 0.6, shared_entity_weight: 1, place_match: -1, time_overlap: 1,
    publication_gap_hours: 96,
  });
  expect(features.margin).toBeCloseTo(0.1, 12);
  // The mean cosine to two unit members whose sum is [1.2, 1.6] is 1.2 / 2.
  expect(features.member_similarity).toBeCloseTo(0.6, 12);
  expect(features.term_similarity).toBeCloseTo(Math.SQRT1_2, 12);
  expect(features.silence_ratio).toBeCloseTo(Math.log1p(2), 12);
  const unstated = measureJoinFeatures({
    score: { founder_similarity: 0.9, similarity: 0.6 }, runnerUp: 0,
    cluster: { ...cluster, places: new Set(), dates: new Set() }, event, rarity,
  });
  expect([unstated.place_match, unstated.time_overlap]).toEqual([0, 0]);
});

test("the join reads countries and dates from headlines and summaries, not the pronoun us", () => {
  const read = createAnchorReader();
  const stated = read([["acme"], ["acme"]], ["Acme tells us its India plant shuts on 12 December."]);
  expect([stated.names, [...stated.places], stated.dates.size]).toEqual([[["acme"]], ["india"], 1]);
  expect([...read([], ["US tariffs hit Acme."]).places]).toEqual(["us"]);
});
