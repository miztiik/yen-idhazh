/** Do the Topics docs pages state the topic run's numbers, and decide their examples as its code does? */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  listPlantedTreeCases, type TopicMetricsRow, type TopicTreeCasesRow, type TopicTreeVerdictsRow,
} from "@idhazh/common-contracts";
import { SimilarityCanariesSchema } from "@idhazh/common-contracts/similarity-judge/canaries";
import { SimilarityJudgeSchema } from "@idhazh/common-contracts/similarity-judge/settings";
import { readServingPreset } from "@idhazh/llama-serving/settings";
import { createNameCheck } from "../src/check-topic-name";
import { areSeriesEditions, readHeadline } from "../src/compare-series-headlines";
import { decideEventTrial } from "../src/decide-tree-trial";
import { makeTreeGroup, mapEventOfGroup, type CaseTree } from "../src/declare-case-tree";
import { JOIN_FEATURES, loadJoinScorerSettings } from "../src/declare-join-scorer";
import { loadQualitySettings } from "../src/declare-quality-settings";
import { MeasureIdSchema, type Story } from "../src/declare-topic-contracts";
import { loadTrackTopicsSettings } from "../src/declare-topic-settings";
import { addCluster, emptyTree, placeStory, type TopicTree } from "../src/declare-topic-tree";
import { digestStoryEvent } from "../src/digest-story-event";
import { explainEvent } from "../src/explain-event";
import { joinStoryCluster, scoreCandidate } from "../src/join-story-cluster";
import { listBlockStrata, listTopicStrata } from "../src/list-tree-candidates";
import { loadMetricRegistry } from "../src/load-metric-registry";
import { measureEventActivity } from "../src/measure-event-activity";
import { readMeasureTargets } from "../src/measure-topic-quality";
import { decidePillGate } from "../src/open-pill-gate";
import { planTreeFit } from "../src/plan-topic-run";
import { frozenQuotas, liveQuotas } from "../src/plan-tree-draw";
import { rankHotTopics } from "../src/rank-hot-topics";
import { TABS } from "../src/report/style-report-page";
import type { Comparison } from "../src/score-reference-groups";
import { nextEventState, type EventState } from "../src/set-event-state";

const root = join(import.meta.dir, "../../..");
const text = (file: string) => readFileSync(join(root, file), "utf8");
const json = (file: string) => JSON.parse(text(file)) as unknown;
const settings = await loadTrackTopicsSettings(root);
const quality = await loadQualitySettings(root);
const judged = quality.judged!;
const scorer = await loadJoinScorerSettings(root);
const registry = await loadMetricRegistry(root);
const judge = SimilarityJudgeSchema.parse(json("config/judges/content-similarity-judge.json"));

type Row = {
  day: number; since: number; count: number; activity: number | null; tau: number | null;
  state: EventState | null; note: "returned" | "restarted" | null;
};
type Reply = Record<string, unknown>;
type Outcome = { why: string; how: string };
type Page = {
  topicSettings: {
    models: { encoder: string; writer: string; judge: string }; fade: { signatureReports: number };
    writing: { briefingSentences: string }; quality: Record<string, { min?: number; max?: number }>;
    cadence: { driftClusters: number; driftShare: number };
  } & Record<string, unknown>;
  topicRules: {
    decideJoin(founder: number, members: { similarity: number; shared: number }[]): { joins: boolean; passed: number };
    followEvent(counts: number[]): Row[];
    rankTopic(counts: number[], wasHot: boolean): {
      publishers: number; eventPublishers: number; hotTopic: boolean; hotEvent: boolean;
    };
    planRun(input: Record<string, unknown>): string | null;
    checkName(name: string, clusters: string[][], taken: string[]): { result: string };
    openGate(input: { cleanDays: number; judged: number; confirmed: number }): { open: boolean };
    TRIAL_CHECKS: { key: string }[];
    decideTrial(passed: Record<string, boolean>): { adopted: boolean; failed: string | null };
  };
  topicExamples: {
    joins: { founder: number; members: [number, number][] }[];
    editions: { a: string; b: string; otherOutlet?: boolean; editions: boolean }[];
    timelines: { days: number[] }[];
    hot: { days: number[]; wasHot: boolean }[];
    naming: { clusters: string[][]; taken: string[]; presets: string[] };
    writing: {
      reports: { story_id: string; date: string; source_name: string; title: string; summary: string }[];
      digests: { reply: Reply & { headline: string }; outcome: { fallback: boolean; reason: string | null } }[];
      explanations: { reply: { why: string; how: string }; outcome: Outcome }[];
      doubts: { words: string; score: number; otherwise: number };
    };
    mapChecks: Record<string, unknown>;
    joinMeasures: Record<string, string>;
    judgeTasks: { task: string; ask: string; answers: string[] }[];
  };
};

// The pages load these scripts in the browser; the test runs the same bytes.
const page = {} as Page;
for (const script of ["list-topic-settings.js", "apply-topic-rules.js", "list-topic-examples.js"]) {
  new Function("globalThis", text(`docs/concepts/topics/${script}`))(page);
}
const { topicSettings: S, topicRules: rules, topicExamples: examples } = page;

test("the topic pages state the numbers the topic run is configured with", async () => {
  const preset = json(settings.encoder.preset_file) as { model_id: string; dimensions: number; max_tokens: number };
  const repo = async (modelsFile?: string) =>
    (await readServingPreset({ configRoot: join(root, "config"), modelsFile })).entry.hf_base_repo!.toLowerCase();
  expect(preset.model_id.toLowerCase()).toContain(S.models.encoder.toLowerCase());
  expect(await repo()).toContain(S.models.writer.toLowerCase().replaceAll(" ", "-"));
  expect(await repo(judge.models_file)).toContain(S.models.judge.toLowerCase().replaceAll(" ", "-"));
  expect(text(settings.briefing.prompt_file)).toContain(`${S.writing.briefingSentences} sentences`);

  const { events, tree, topics, cadence, labels, digests, explanations, briefing, hot } = settings;
  expect(explanations.faithfulness_floor).toBe(digests.faithfulness_floor);
  expect(briefing.faithfulness_floor).toBe(digests.faithfulness_floor);
  const planted = SimilarityCanariesSchema.parse(json("config/judges/content-similarity-canaries.json"));
  const total = (quotas: readonly { quota: number }[]) => quotas.reduce((sum, one) => sum + one.quota, 0);
  const days = ({ from, to }: { from: string; to: string }) => (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
  expect(days(judged.holdout)).toBe(days(judged.tune));
  const targets = readMeasureTargets(registry, settings.quality.targets);
  expect<Record<string, unknown>>(S).toEqual({
    windowDays: settings.window_days,
    models: S.models,
    encoder: { dimensions: preset.dimensions, tokens: preset.max_tokens },
    join: {
      founderFloor: tree.founder_floor, recentReports: tree.recent_members, linkSimilarity: events.link_similarity,
      anchoredSimilarity: events.anchored_similarity, anchoredShared: events.anchored_shared,
      candidates: tree.retrieval_candidates,
    },
    series: { headlineOverlap: events.series!.headline_overlap },
    links: { floor: tree.relation_floor, fanout: tree.edge_fanout },
    fade: {
      tauMultiple: tree.tau_median_multiple, tauPriorGaps: tree.tau_prior_gaps, tauMin: tree.tau_min_days,
      tauMax: tree.tau_max_days, activeEnter: tree.active_enter, activeExit: tree.active_exit,
      dormantBelow: tree.dormant_below, dormantAfterDays: tree.dormant_after_days,
      dormantAfterTaus: tree.dormant_after_taus, signatureReports: tree.signature_min_contributions,
      signatureMonths: tree.signature_months, anchorMonths: tree.anchor_months,
    },
    topics: {
      dimensions: topics.umap.n_components, minClusterSize: topics.hdbscan.min_cluster_size,
      ngramMax: topics.vectorizer.ngram_max, keywordCandidates: topics.keywords.candidates,
      keywords: topics.keywords.top_n, assignPercentile: topics.assign_percentile, assignFloor: topics.assign_floor,
    },
    cadence: {
      fitEveryDays: cadence.fit_every_days, driftClusters: cadence.drift_min_groups,
      driftShare: targets.new_unassigned_share!.at_most, keepNameShare: cadence.label_reuse_overlap,
    },
    revise: {
      agreeingRuns: tree.merge_split_agreeing_runs, mergeGapDays: tree.merge_gap_days,
      heaviestNames: tree.topic_term_count, sharedNames: tree.topic_shared_terms,
      intruderReadings: tree.intruder_min_readings, intruderFloor: tree.intruder_accuracy_floor,
    },
    names: {
      words: labels.name_words, wordSupport: labels.word_support, heldOut: labels.audit_share,
      maxTopics: labels.max_topics,
    },
    writing: {
      digestEvents: digests.max_events, digestReports: digests.max_reports, explainEvents: explanations.max_events,
      explainReports: explanations.max_reports, supportFloor: digests.faithfulness_floor,
      copiedWords: explanations.copied_words, briefingEvents: briefing.events,
      briefingSentences: S.writing.briefingSentences, reportTabs: TABS.length,
    },
    hot: {
      activityRatio: hot.activity_ratio, exitRatio: hot.exit_ratio, baselineDays: hot.baseline_days,
      minPublishers: hot.min_outlets, publisherHours: hot.outlet_hours, eventPublishers: hot.event_outlets,
      eventHours: hot.event_hours, maxTopics: hot.max_topics, maxDayShare: hot.max_home_share,
      pillDays: hot.pill_days, staleHours: hot.stale_after_hours, cleanDays: hot.clean_days,
      judgedStories: hot.min_precision_cases, judgedShare: hot.min_placement_precision,
    },
    quality: Object.fromEntries(Object.entries(targets).map(([id, { at_least, at_most }]) =>
      [id, { ...at_least === undefined ? {} : { min: at_least }, ...at_most === undefined ? {} : { max: at_most } }])),
    judge: {
      liveQuestions: total(liveQuotas(registry, judged, 0)),
      frozenQuestions: (["tune", "holdout"] as const).reduce((sum, window) => sum + total(frozenQuotas(
        registry, judged, judged.frozen_nightly[`${window}_joins`], judged.frozen_nightly[`${window}_blocks`])), 0),
      nightlyLimit: judge.tree_cases.nightly_limit, plantedCases: listPlantedTreeCases(planted.tree_cases).length,
      verdictLagDays: judged.verdict_lag_days, auditCases: judged.audit_cases,
      resamples: judged.bootstrap.resamples, confidence: judged.bootstrap.confidence,
    },
    trials: {
      joinStep: judged.join_trial_step, missedRise: judged.missed_join_ceiling.max_rise,
      tuneCases: judged.min_trial_cases, differentCases: judged.min_different_event_cases,
      expiryDays: judged.trial_expiry_days, windowDays: days(judged.tune),
    },
    scorer: {
      measures: JOIN_FEATURES.length, fitCases: scorer.min_cases, holdoutJoins: scorer.min_holdout_joins,
      precisionFloor: scorer.precision_floor, auditJoins: scorer.min_audit_joins,
    },
  });
});

test("every number a topic page writes into its text names a setting", () => {
  const list = text("docs/assets/list-docs-pages.js");
  const pages = [...list.matchAll(/'(concepts\/topics\/[\w-]+\.html)'/g)].map(found => found[1]!);
  expect(pages).toContain("concepts/topics/index.html");
  for (const file of pages) {
    for (const [, path] of text(`docs/${file}`).matchAll(/data-setting="([^"]+)"/g)) {
      const value = path!.split(".").reduce<unknown>((held, key) => (held as Record<string, unknown>)?.[key], S);
      expect(["number", "string"], `${file} names ${path}`).toContain(typeof value);
    }
  }
});

test("the map checks, join measures and judge questions listed are the ones the run has", () => {
  expect(Object.keys(examples.mapChecks).sort()).toEqual([...MeasureIdSchema.options].sort());
  expect(Object.keys(examples.joinMeasures)).toEqual([...JOIN_FEATURES]);
  expect(examples.judgeTasks.map(one => one.task).sort()).toEqual(Object.keys(judge.tree_cases.prompt_files).sort());
});

const unit = (similarity: number) => [similarity, Math.sqrt(1 - similarity * similarity)];
const NAMES = [["alpha"], ["beta"], ["gamma"]];

test("the join page decides as the linker does, both sides of every floor", () => {
  const policy = {
    founder_floor: settings.tree.founder_floor, link_similarity: settings.events.link_similarity,
    anchored_similarity: settings.events.anchored_similarity, anchored_shared: settings.events.anchored_shared,
  };
  const member = [0.849, 0.851, 0.899, 0.901].flatMap(similarity => [1, 2].map(shared => ({ similarity, shared })));
  const cases = [0.749, 0.751, 0.9].flatMap(founder => [
    ...member.map(one => ({ founder, members: [one] })),
    ...member.flatMap(a => member.map(b => ({ founder, members: [a, b] }))),
    ...member.flatMap(a => member.map(b => ({ founder, members: [a, b, a] }))),
  ]);
  cases.push(...examples.joins.map(one =>
    ({ founder: one.founder, members: one.members.map(([similarity, shared]) => ({ similarity, shared })) })));
  for (const { founder, members } of cases) {
    const cluster = { centroid: [1, 0], names: NAMES };
    const event = {
      event_id: "event", founder: unit(founder), sum: unit(founder),
      recent: members.map(one => ({ vector: unit(one.similarity), names: NAMES.slice(0, one.shared) })),
    };
    const shown = rules.decideJoin(founder, members);
    expect([shown.joins, shown.passed], JSON.stringify({ founder, members })).toEqual([
      joinStoryCluster(cluster, [event], policy).joined !== null, scoreCandidate(cluster, event, policy).recent_passed,
    ]);
  }
});

test("the edition examples are told apart as the linker tells them", () => {
  for (const { a, b, otherOutlet, editions } of examples.editions) {
    const read = (title: string, source_name: string, date: string) => readHeadline({ title, source_name, date });
    expect(areSeriesEditions(
      read(a, "Outlet A", "2026-11-01"), read(b, otherOutlet ? "Outlet B" : "Outlet A", "2026-11-02"),
      settings.events.series!), `${a} | ${b}`).toBe(editions);
  }
});

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const START = Date.parse("2026-11-01T00:00:00Z");
const at = (day: number, hour: number) => new Date(START + day * DAY_MS + hour * HOUR_MS).toISOString();

/** Adds one event whose reports arrive at noon of the given days, one story cluster a day. */
function addEvent(tree: TopicTree, id: string, days: readonly number[], name: string | null, topic: string | null) {
  tree.events.set(id, {
    id, topic_id: topic, topic_weight: topic === null ? null : { value: 1, version: "v" }, name,
    created_at: at(0, 0), last_report_at: at(0, 0), state: null, founder_story_id: `${id}-0`, founder_cluster_id: id,
    recent: [], names: [], named_after: [], digest_named: false, weighed: true, cluster_ids: new Set(),
  });
  const published: Story[] = [];
  const publishers = new Map<number, number>();
  days.forEach((day, index) => {
    const cluster = `${id}-day-${day}`;
    if (!tree.clusters.has(cluster)) {
      addCluster(tree, {
        id: cluster, event_id: id, name: null, created_at: at(day, 12), last_report_at: at(day, 12),
        contributions: 0, weight: null,
      });
    }
    const publisher = (publishers.get(day) ?? 0) + 1;
    publishers.set(day, publisher);
    const story = `${id}-${index}`;
    const title = `Monsoon floods report ${story}`;
    placeStory(tree, {
      id: story, cluster_id: cluster, created_at: at(day, 12), published_at: at(day, 12), day: at(day, 12).slice(0, 10),
      url_key: story, text_sha: story, contributes: true, names: [],
    });
    published.push({
      story_id: story, date: at(day, 12).slice(0, 10), published_at: at(day, 12), source_id: `p${publisher}`,
      source_name: `Publisher ${publisher} - World`, title, summary: title, url: `https://example.test/${story}`,
      same_story_as: null, ran_earlier: [],
    });
  });
  return published;
}

/** A tree whose typical gap between report days is one day, as the pages assume. */
function quietTree() {
  const tree = emptyTree();
  for (const id of ["filler-a", "filler-b", "filler-c"]) addEvent(tree, id, [-9, -8, -7], null, null);
  return tree;
}

const reportDays = (counts: readonly number[], from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index)
    .flatMap(day => Array.from({ length: counts[day]! }, () => day));

test("the timelines fade, leave and come back as the run's events do", () => {
  // A single report, silent long enough to go, then another: too small to keep a signature.
  const lone = [1, ...Array<number>(20).fill(0), 1];
  const notes: (string | null)[] = [];
  for (const days of [...examples.timelines.map(one => one.days), lone]) {
    const counts = Array.from({ length: 35 }, (_, day) => days[day] ?? 0);
    const rows = rules.followEvent(counts);
    notes.push(...rows.map(row => row.note).filter(note => note !== null));
    for (const row of rows) {
      if (row.activity === null) continue;
      const tree = quietTree();
      addEvent(tree, "event", reportDays(counts, row.since, row.day), "Monsoon floods", null);
      const measure = measureEventActivity(tree, Date.parse(at(row.day, 23)), settings.tree).get("event")!;
      expect(row.activity).toBeCloseTo(measure.activity, 9);
      expect(row.tau).toBeCloseTo(measure.tau_days, 9);
      const before = rows[row.day - 1];
      const previous = before === undefined || before.since !== row.since ? null : before.state;
      const held = measure.last_day! >= at(row.day - settings.window_days + 1, 0).slice(0, 10);
      expect(row.state, `day ${row.day + 1}`).toBe(nextEventState(previous, measure, settings.tree, held));
    }
    for (const [day, row] of rows.entries()) {
      if (row.note === null) continue;
      expect(rows[day - 1]!.state).toBe("dormant");
      const size = reportDays(counts, rows[day - 1]!.since, day - 1).length;
      expect(row.note).toBe(size >= settings.tree.signature_min_contributions ? "returned" : "restarted");
    }
  }
  expect(notes.sort()).toEqual(["restarted", "returned"]);
});

test("the hot page ranks a topic and its event as the ranking does", () => {
  const cases = examples.hot.flatMap(one => [one, { ...one, wasHot: !one.wasHot }]);
  for (const { days, wasHot } of cases) {
    const tree = quietTree();
    tree.topics.set("topic", {
      id: "topic", name: "Monsoon Floods", created_at: at(0, 0), centroid: [], assign_threshold: 0.5,
      first_seen: "2026-11-01", keywords: [], summary: null, label_reason: null, named_after: [], runs_seen: 1,
      fitted_on: "2026-11-01",
    });
    const stories = addEvent(tree, "event", reportDays(days, 0, days.length - 1), "Monsoon floods", "topic");
    const ranked = rankHotTopics({
      tree, stories, to: at(days.length - 1, 0).slice(0, 10), countedAt: new Date(at(days.length - 1, 23)),
      settings: { hot: settings.hot, tree: settings.tree, labels: settings.labels },
      hotTopics: new Set(wasHot ? ["topic"] : []), refusedNames: [],
    });
    const shown = rules.rankTopic(days, wasHot);
    const entry = (kind: "topic" | "event") => ranked.entries.find(one => one.kind === kind);
    expect([entry("topic") !== undefined, entry("event") !== undefined], JSON.stringify({ days, wasHot }))
      .toEqual([shown.hotTopic, shown.hotEvent]);
    if (shown.hotTopic) expect(entry("topic")!.outlets).toBe(shown.publishers);
    if (shown.hotEvent) expect(entry("event")!.outlets).toBe(shown.eventPublishers);
  }
});

test("the pill gate on the page opens as the run's gate does", () => {
  const day = (back: number) => at(30 - back, 0).slice(0, 10);
  const treeRow = (back: number, broken: number) => ({
    date: day(back), metric_id: "events_across_topics", population: "live", numerator: broken, denominator: 10,
  }) as TopicMetricsRow;
  const caseRow = (case_id: string, task: string, planted: string | null) => ({
    date: day(1), run_id: `${day(1)}-1`, case_id, task, day_gap: 0, sampling_probability: 1, window: "live",
    planted_expected: planted, features: [], topic_name: "Monsoon Floods",
    subject_ids: ["new_report", "member"].map(role =>
      ({ story_key: `${case_id}${role}`, day: day(1), role, story_cluster_id: "c", event_id: "e" })),
  }) as unknown as TopicTreeCasesRow;
  const verdict = (case_id: string, answer: string) => ({
    date: day(1), run_id: "night", case_id, judge_model: "judge", answer, answer_swapped: answer, readings_agree: true,
  }) as unknown as TopicTreeVerdictsRow;
  const { clean_days, min_precision_cases, min_placement_precision } = settings.hot;
  const short = Math.floor(min_precision_cases * min_placement_precision) - 1;
  for (const [cleanDays, count, confirmed] of [
    [clean_days, min_precision_cases, min_precision_cases], [clean_days - 1, min_precision_cases, min_precision_cases],
    [clean_days, min_precision_cases - 1, min_precision_cases - 1], [clean_days, min_precision_cases, short],
    [clean_days, min_precision_cases, Math.ceil(min_precision_cases * min_placement_precision)],
  ] as const) {
    const pills = Array.from({ length: count }, (_, index) => caseRow(`pill-${index}`, "pill_check", null));
    const { gate } = decidePillGate({
      rows: [...Array.from({ length: cleanDays }, (_, back) => treeRow(back, 0)), treeRow(cleanDays, 1)],
      cases: [caseRow("planted", "same_occurrence", "YES"), ...pills],
      verdicts: [verdict("planted", "YES"),
        ...pills.map((row, index) => verdict(row.case_id, index < confirmed ? "YES" : "NO"))],
      registry, hot: settings.hot,
    });
    expect(rules.openGate({ cleanDays, judged: count, confirmed }).open).toBe(gate.open);
  }
});

test("the plan page fits and updates when the run does", () => {
  const recipe = { preset_sha256: "p" } as never;
  const fittedOn = "2026-11-01";
  const { driftClusters, driftShare } = S.cadence;
  for (const changed of [false, true]) {
    for (const noTopics of [false, true]) {
      for (const daysSinceFit of [0, settings.cadence.fit_every_days - 1, settings.cadence.fit_every_days]) {
        for (const [newClusters, unplacedShare, drift] of [
          [driftClusters, driftShare + 0.01, true], [driftClusters - 1, 1, false], [200, driftShare, false],
        ] as const) {
          const day = new Date(Date.parse(fittedOn) + daysSinceFit * DAY_MS).toISOString().slice(0, 10);
          const expected = planTreeFit({
            lastFit: noTopics ? null : fittedOn, recipeChanged: changed, mode: "auto", recipe, day,
            previous: noTopics ? null
              : { topics: [{}], recipe, fitted_on: fittedOn, refit_due: drift } as never,
            fitEveryDays: settings.cadence.fit_every_days,
          });
          expect(rules.planRun({ changed, noTopics, daysSinceFit, newClusters, unplacedShare }),
            JSON.stringify({ changed, noTopics, daysSinceFit, drift })).toBe(expected);
        }
      }
    }
  }
});

test("the name page checks names as the run does", () => {
  const { clusters, taken, presets } = examples.naming;
  const check = createNameCheck({ clusters, taken, settings: settings.labels });
  const names = [
    ...presets, "Flooding", "Rains", "U.S. Floods", "Floods.", "<b>Floods</b>", "of the", "Rescued Villages",
    "Damaging Rain", "City Street", "Heatwaves", "Monsoon Flood", "Valley Floods", "VALLEY",
    "Monsoon Floods Damage Crops Now",
  ];
  for (const name of names) expect(rules.checkName(name, clusters, taken).result, name).toBe(check(name));
});

const signal = new AbortController().signal;
const scoreLikeThePage = async (_premise: string, claim: string) => {
  const { words, score, otherwise } = examples.writing.doubts;
  return claim.includes(words) ? score : otherwise;
};

test("the summary examples are published or refused as the digest writer does", async () => {
  const { reports, digests } = examples.writing;
  for (const { reply, outcome } of digests) {
    const digest = await digestStoryEvent({
      reports, settings: settings.digests, system: "", generate: async () => JSON.stringify(reply),
      score: scoreLikeThePage, signal,
    });
    expect({ fallback: digest.fallback, reason: digest.reasons[0] ?? null }).toEqual(outcome);
    expect(digest.headline).toBe(outcome.fallback ? reports[0]!.title : reply.headline);
  }
});

test("the why and how examples are kept or dropped as the explainer does", async () => {
  const { reports, explanations } = examples.writing;
  for (const { reply, outcome } of explanations) {
    const answer = await explainEvent({
      reports, settings: settings.explanations, system: "", generate: async () => JSON.stringify(reply),
      score: scoreLikeThePage, signal,
    });
    for (const key of ["why", "how"] as const) {
      expect(answer[key]).toBe(outcome[key] === "kept" ? reply[key] : null);
      if (outcome[key] === "unknown") expect(reply[key]).toBe("unknown");
    }
    const dropped = [outcome.why, outcome.how].filter(one => one !== "kept" && one !== "unknown");
    expect([...answer.reasons].sort()).toEqual([...new Set(dropped)].sort());
  }
});

test("the odd-one-out and grouping questions show as many reports as the page says", () => {
  const story = (id: string): Story => ({
    story_id: id, date: "2026-11-01", published_at: at(0, 6), source_id: id, source_name: "Wire", title: `Report ${id}`,
    summary: `Report ${id}`, url: `https://example.test/${id}`, same_story_as: null, ran_earlier: [],
  });
  const events = Array.from({ length: 7 }, (_, index) => ({
    event_id: `event-${index}`, topic_id: index < 5 ? 0 : 1, group_ids: [`group-${index}`],
    central_group_id: `group-${index}`, story_ids: [`group-${index}-story`],
  }));
  events[0] = { ...events[0]!, group_ids: ["group-0", "a", "b", "c", "d", "e"] };
  const groups = new Map(events.flatMap(event => event.group_ids).map(id =>
    [id, makeTreeGroup(id, id === "group-0" ? [story(`${id}-story`), story("copy")] : [story(`${id}-story`)], [1, 0])]));
  const tree: CaseTree = {
    groups, members: new Map(), events, eventOfGroup: mapEventOfGroup(events), decisions: [],
  };
  const topics = [0, 1].map(topic_id => ({ topic_id, topic_key: `topic-${topic_id}`, centroid: [1, 0] }));
  const asked = (strata: ReturnType<typeof listTopicStrata>, task: string) =>
    strata.find(one => one.name === task)!.units[0]!.build()[0]!.subjects.length;
  const topicStrata = listTopicStrata({ topics, events }, tree, "seed");
  const sizes = {
    odd_story: asked(topicStrata, "odd_story"), odd_event: asked(topicStrata, "odd_event"),
    block_grouping: asked(listBlockStrata(tree, 0.5, judged), "block"),
  };
  const question = (task: string) => examples.judgeTasks.find(one => one.task === task)!;
  for (const task of ["odd_story", "odd_event"] as const) {
    expect(question(task).answers).toEqual([`A number from 1 to ${sizes[task]}`]);
  }
  expect(sizes.block_grouping).toBe(6);
  expect(question("block_grouping").ask).toContain("six");
});

test("the trial page adopts and holds as the run's trial does", () => {
  const comparison = (held: Partial<Comparison>): Comparison =>
    ({ current: 0, candidate: 0, gain: 0, low: 0, high: 0, ...held });
  const reasons: Record<string, RegExp> = {
    enoughCases: /judged tune cases of two events/, surelyFewerWrong: /reaches zero/,
    missedUnderCeiling: /over the ceiling/, groupingNotWorse: /^event_\w+ got worse/,
    weakestNotWorse: /weakest link got worse/, holdoutNotWorse: /holdout/,
  };
  const missedRise = judged.missed_join_ceiling.max_rise;
  const differentCases = judged.min_different_event_cases;
  const keys = rules.TRIAL_CHECKS.map(one => one.key);
  for (let mask = 0; mask < 2 ** keys.length; mask++) {
    const passed = Object.fromEntries(keys.map((key, bit) => [key, (mask & (1 << bit)) === 0]));
    const decision = decideEventTrial({
      tune: new Map([
        ["event_wrong_join_share", comparison({ gain: -0.05, low: -0.08, high: passed.surelyFewerWrong ? -0.02 : 0.01 })],
        ["event_ceaf_e_f1", comparison({ high: passed.groupingNotWorse ? 0.01 : -0.01 })],
      ]),
      tuneAgainstReference: new Map([["event_missed_join_share",
        comparison({ current: 0.1, candidate: 0.1 + missedRise + (passed.missedUnderCeiling ? 0 : 0.01) })]]),
      holdout: new Map([["event_wrong_join_share", comparison({ gain: passed.holdoutNotWorse ? 0 : 0.01 })]]),
      weakest: { current: { low: 0.5, high: 0.6 }, candidate: { low: 0.3, high: passed.weakestNotWorse ? 0.55 : 0.4 } },
      maxMissedJoinRise: missedRise, tuneDifferentCases: differentCases - (passed.enoughCases ? 0 : 1),
      minDifferentCases: differentCases,
    });
    const shown = rules.decideTrial(passed);
    expect(shown.adopted, JSON.stringify(passed)).toBe(decision.status === "active");
    if (shown.failed !== null) expect(decision.reason).toMatch(reasons[shown.failed]!);
  }
});
