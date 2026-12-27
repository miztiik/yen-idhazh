/** Which verdict rows and judge measures does one night's topic-tree judging file? */
import {
  TopicMetricsRowContract, TopicTreeVerdictsRowContract,
  type CouncilCell, type TopicMetricsRow, type TopicTreeVerdictsRow,
} from "@idhazh/common-contracts";
import { TopicMetricsRegistrySchema } from "@idhazh/common-contracts/config-files/topic-metrics";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { readCouncilFile } from "@idhazh/serve-pipeline-apis/council-files";
import { canonicalSimilarityJson } from "./canonical-similarity-json";
import type { SimilaritySettlementInput } from "./declare-similarity-settlement";
import { TreeShardFileSchema, type PreparedTreeCases, type TreeReading } from "./declare-tree-judge-files";
import { TREE_VERDICTS_LEDGER } from "./prepare-tree-cases";
import { decodeUtf8 } from "./read-similarity-config";
import { shaText } from "./similarity-digests";

export const METRICS_LEDGER = "topic-metrics";
const PRODUCER = "stages.settle_tree_verdicts";

type Value = { metric_id: string; numerator: number; denominator: number };

/** The judge's own health, which says whether tonight's verdicts may count. */
export function measureTreeJudge(prepared: PreparedTreeCases, readings: readonly TreeReading[]): Value[] {
  const byCase = new Map(readings.map(reading => [reading.case_id, reading]));
  const planted = prepared.cases.filter(held => held.planted_expected !== null);
  const caught = planted.filter(held => {
    const reading = byCase.get(held.case_id);
    return reading?.answer === held.planted_expected && reading.answer_swapped === held.planted_expected;
  }).length;
  const real = prepared.cases.filter(held => held.planted_expected === null);
  const both = readings.filter(reading => reading.answer !== null && reading.answer_swapped !== null);
  const resolved = real.filter(held => {
    const reading = byCase.get(held.case_id);
    return reading?.readings_agree === true && reading.answer !== "UNCLEAR";
  }).length;
  return [
    { metric_id: "judge_planted_caught", numerator: caught, denominator: planted.length },
    { metric_id: "judge_same_answer", numerator: both.filter(reading => reading.readings_agree).length, denominator: both.length },
    { metric_id: "judge_unresolved_share", numerator: real.length - resolved, denominator: real.length },
    { metric_id: "judge_minutes", numerator: readings.reduce((sum, reading) => sum + reading.decode_seconds, 0) / 60,
      denominator: readings.length === 0 ? 0 : 1 },
  ];
}

export async function settleTreeVerdicts(input: {
  /** The config folder, already resolved. */
  configRoot: string; cell: CouncilCell; prepared: PreparedTreeCases;
  files: readonly { shard: number; bytes: Buffer }[]; save: SimilaritySettlementInput["save"];
}): Promise<boolean> {
  const { configRoot, cell, prepared, save } = input;
  const readings: TreeReading[] = [];
  const models = new Set<string>();
  for (const file of input.files) {
    const parsed = TreeShardFileSchema.parse(JSON.parse(decodeUtf8(file.bytes)));
    if (parsed.date !== cell.date || parsed.run_id !== cell.run_id || parsed.attempt !== cell.attempt
      || parsed.work_part_index !== file.shard) throw new Error("A tree verdict file belongs to another shard");
    readings.push(...parsed.readings);
    models.add(parsed.judge_model);
  }
  if (models.size !== 1) {
    writeEventLine({ event: "tree_verdicts_without_one_judge", date: cell.date, judges: models.size });
    return false;
  }
  const judge_model = [...models][0]!;
  const verdicts: TopicTreeVerdictsRow[] = readings.map(reading => TopicTreeVerdictsRowContract.schema.parse({
    date: cell.date, run_id: cell.run_id, case_id: reading.case_id, judge_model,
    prompt_digest: reading.prompt_digest, answer: reading.answer, answer_swapped: reading.answer_swapped,
    readings_agree: reading.readings_agree, decode_seconds: reading.decode_seconds,
  }));
  const saved = await save(TREE_VERDICTS_LEDGER, TopicTreeVerdictsRowContract, verdicts, PRODUCER);

  const { metrics } = TopicMetricsRegistrySchema.parse(JSON.parse(decodeUtf8(
    await readCouncilFile(configRoot, "topic-metrics.json"))));
  const registry = new Map(metrics.map(metric => [metric.id, metric]));
  const setting_digest = shaText(canonicalSimilarityJson(
    { judge_model, prompts: [...new Set(readings.map(reading => reading.prompt_digest))].sort() }, false));
  const rows: TopicMetricsRow[] = measureTreeJudge(prepared, readings).flatMap(value => {
    const metric = registry.get(value.metric_id);
    if (metric === undefined || value.denominator === 0) return [];
    return [TopicMetricsRowContract.schema.parse({
      date: cell.date, run_id: cell.run_id, metric_id: metric.id, metric_version: metric.version,
      level: metric.level, population: "live", numerator: value.numerator, denominator: value.denominator,
      interval_low: null, interval_high: null, setting_digest, judge_fingerprint: `${judge_model} ${setting_digest.slice(0, 16)}`,
    })];
  });
  const measured = await save(METRICS_LEDGER, TopicMetricsRowContract, rows, PRODUCER);
  return saved || measured;
}
