/** Has the hot-topic pill earned its place on the home page, and which topic names did the judge find too narrow? */
import {
  readTopicName, type HotPillGate, type TopicMetricsRow, type TopicTreeCasesRow, type TopicTreeVerdictsRow,
} from "@idhazh/common-contracts";
import type { TopicMetricsRegistry } from "@idhazh/common-contracts/config-files/topic-metrics";
import { nameKey } from "./check-topic-name";
import type { HotSettings } from "./declare-hot-settings";
import { readMetricHistory } from "./file-metric-rows";
import { labelsOfRow, listAnsweredCases, readTreeHistory, resolveVerdicts, utcDayBefore } from "./read-judged-cases";
import { measureTallies, tallyCase } from "./score-reference-groups";

export type PillEvidence = { gate: HotPillGate; refusedNames: string[] };

/** With nothing measured the pill stays hidden and no name is refused. */
export const NO_EVIDENCE: PillEvidence = {
  gate: { open: false, clean_days: 0, judged_stories: 0, judged_precision: null }, refusedNames: [],
};

/** Measured days, newest first, until the first that broke a tree rule the registry vetoes on. */
export function countCleanDays(rows: readonly TopicMetricsRow[], registry: TopicMetricsRegistry): number {
  const ceilings = new Map(registry.metrics.flatMap(metric =>
    metric.level === "tree" && metric.role === "veto" && metric.target?.at_most !== undefined
      ? [[metric.id, metric.target.at_most] as const] : []));
  const broken = new Map<string, boolean>();
  for (const row of rows) {
    const ceiling = ceilings.get(row.metric_id);
    if (ceiling === undefined || row.population !== "live") continue;
    broken.set(row.date, (broken.get(row.date) ?? false) || row.numerator / row.denominator > ceiling);
  }
  let clean = 0;
  for (const date of [...broken.keys()].sort().reverse()) {
    if (broken.get(date)) break;
    clean++;
  }
  return clean;
}

export function decidePillGate(input: {
  /** topic-metrics rows of the days the gate reads. */
  rows: readonly TopicMetricsRow[];
  cases: readonly TopicTreeCasesRow[];
  verdicts: readonly TopicTreeVerdictsRow[];
  registry: TopicMetricsRegistry;
  hot: HotSettings;
}): PillEvidence {
  const { hot } = input;
  const answered = listAnsweredCases(input.cases, resolveVerdicts(input.cases, input.verdicts), "live");
  const pilled = answered.filter(one => one.judged.task === "pill_check")
    .map(one => tallyCase(one.judged, labelsOfRow(one.row))).filter(tally => Object.keys(tally).length > 0);
  const [share] = measureTallies(pilled);
  const precision = share === undefined ? null : share.numerator / share.denominator;

  // A name is too narrow once its own topic's held-out headlines miss it at least as often as they fit it.
  const coverage = new Map<string, { name: string; fits: number; misses: number }>();
  for (const { row, judged } of answered) {
    const name = judged.task === "name_coverage" && judged.subjects[0]!.role === "held_out"
      ? readTopicName(row.features) : null;
    if (name === null || !judged.agreed || (judged.answer !== "YES" && judged.answer !== "NO")) continue;
    const held = coverage.get(nameKey(name)) ?? { name, fits: 0, misses: 0 };
    held[judged.answer === "YES" ? "fits" : "misses"] += 1;
    coverage.set(nameKey(name), held);
  }

  const clean_days = countCleanDays(input.rows, input.registry);
  return {
    gate: {
      open: clean_days >= hot.clean_days && pilled.length >= hot.min_precision_cases
        && precision !== null && precision >= hot.min_placement_precision,
      clean_days, judged_stories: pilled.length, judged_precision: precision,
    },
    refusedNames: [...coverage.values()].filter(one => one.misses > 0 && one.misses >= one.fits).map(one => one.name),
  };
}

/** The named days the gate reads: the tree's answers for the clean days, its metrics for twice as long. */
export async function readPillEvidence(
  root: string, today: string, hot: HotSettings, registry: TopicMetricsRegistry,
): Promise<PillEvidence> {
  const [rows, history] = await Promise.all([
    readMetricHistory(root, utcDayBefore(today, -1), hot.clean_days * 2),
    readTreeHistory(root, today, hot.clean_days),
  ]);
  return decidePillGate({ rows, cases: history.cases, verdicts: history.verdicts, registry, hot });
}
