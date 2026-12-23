/** Which quality measurements does the complete, identity-bound offline evidence support? */
import { mkdir, readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import {
  ContentSimilarityEvaluationConfigSchema,
  deriveEvaluationDocumentSha256,
  deriveEvaluationTextDigest,
  EVALUATION_PREDICTIONS,
  EVALUATION_REPORT_VERSION,
  EvaluationClassMetricsSchema,
  EvaluationLabelsSchema,
  EvaluationReportSchema,
  EvaluationRunSchema,
  EvaluationSetSchema,
  EvaluationStreamReportSchema,
  formatEvaluationCanonicalJson,
  SAME_STORY_VERDICTS,
  type ContentSimilarityEvaluationConfig,
  type EvaluationAnnotation,
  type EvaluationBlocker,
  type EvaluationCase,
  type EvaluationClassMetrics,
  type EvaluationLabels,
  type EvaluationPrediction,
  type EvaluationReading,
  type EvaluationReport,
  type EvaluationRun,
  type EvaluationSet,
  type EvaluationStream,
  type EvaluationStreamReport,
  type IntervalReason,
  type SameStoryVerdict,
} from "@idhazh/common-contracts";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import {
  classifyChatReply,
  emitEvaluationEvent,
  loadOfflineSimilarityRuntime,
  type EvaluationEventSink,
  type OfflineSimilarityRuntime,
} from "./capture-similarity-evaluation";
import { compareText } from "./declare-similarity-preparation";
import {
  DEFAULT_CONFIG_DIR,
  loadSimilarityEvaluationTuning,
  REPO_ROOT,
  resolvePrivateEvaluationOutput,
  validateEvaluationSetInputs,
} from "./freeze-similarity-evaluation";
import { decodeUtf8 } from "./read-similarity-config";

const STREAMS: readonly EvaluationStream[] = ["representative", "challenge"];
const RATE_COUNT = 2 * SAME_STORY_VERDICTS.length;

function collectQualifiedLabels(
  evaluation: EvaluationSet,
  labels: EvaluationLabels | null,
): { qualified: Map<string, SameStoryVerdict>; blockers: Set<EvaluationBlocker> } {
  if (labels === null) {
    return { qualified: new Map(), blockers: new Set(["missing_labels"]) };
  }
  const blockers = new Set<EvaluationBlocker>();
  if (
    labels.set_sha256 !== deriveEvaluationDocumentSha256(evaluation)
    || labels.rubric_sha256 !== deriveEvaluationTextDigest(labels.rubric)
  ) {
    return { qualified: new Map(), blockers: new Set(["provenance_mismatch"]) };
  }
  const casesById = new Map(evaluation.cases.map(entry => [entry.case_id, entry]));
  const annotationsByCase = new Map<string, EvaluationAnnotation[]>(
    evaluation.cases.map(entry => [entry.case_id, []]),
  );
  for (const row of labels.annotations) {
    const entry = casesById.get(row.case_id);
    if (entry === undefined || row.input_sha256 !== entry.input_sha256) {
      blockers.add("provenance_mismatch");
    } else {
      annotationsByCase.get(row.case_id)!.push(row);
    }
  }
  const qualified = new Map<string, SameStoryVerdict>();
  for (const entry of evaluation.cases) {
    const rows = annotationsByCase.get(entry.case_id)!;
    if (rows.length === 0) continue;
    const distinctVerdicts = new Set(rows.map(row => row.verdict));
    if (distinctVerdicts.size !== 1) continue;
    const roles = new Set(rows.map(row => row.role));
    const hasRequiredRoles = entry.split === "confirmation"
      ? roles.has("primary") && roles.has("independent")
      : roles.has("primary");
    if (hasRequiredRoles && rows.every(row => row.origin === "human")) {
      qualified.set(entry.case_id, rows[0]!.verdict);
    }
  }
  return { qualified, blockers };
}

function collectLabelBlockers(
  cases: readonly EvaluationCase[],
  labels: EvaluationLabels | null,
): Set<EvaluationBlocker> {
  const blockers = new Set<EvaluationBlocker>();
  for (const entry of cases) {
    const rows = labels === null
      ? []
      : labels.annotations.filter(row => row.case_id === entry.case_id && row.input_sha256 === entry.input_sha256);
    const roles = new Set(rows.map(row => row.role));
    const hasRequiredRoles = entry.split === "confirmation"
      ? roles.has("primary") && roles.has("independent")
      : roles.has("primary");
    if (!hasRequiredRoles) blockers.add("missing_labels");
    if (rows.some(row => row.origin !== "human")) blockers.add("unqualified_labels");
    if (new Set(rows.map(row => row.verdict)).size > 1) blockers.add("conflicting_labels");
  }
  return blockers;
}

function readingMatchesPolicy(
  reading: EvaluationReading,
  caseEntry: EvaluationCase,
  reverse: boolean,
  runtime: OfflineSimilarityRuntime,
): boolean {
  if (reading.request_json.length !== 1 || reading.raw_response.length !== 1) return false;
  if (reading.thinking_spans !== (runtime.thinks ? 1 : 0)) return false;
  const [left, right] = reverse
    ? [caseEntry.right, caseEntry.left]
    : [caseEntry.left, caseEntry.right];
  const expectedRequest = runtime.buildRequest(left.summary, right.summary);
  if (reading.request_json[0] !== JSON.stringify(expectedRequest)) return false;
  const reply = classifyChatReply(reading.raw_response[0]!, runtime.judge.explanation);
  if (reading.usage_reported !== reply.usageReported) return false;
  return (
    reading.verdict === reply.verdict
    && reading.refusal_reason === reply.refusalReason
    && reading.grammar_applied === (reply.verdict !== null)
    && reading.prompt_tokens === reply.promptTokens
    && reading.completion_tokens === reply.completionTokens
    && reading.first_token_margin === null
    && reading.first_token_window === null
  );
}

function collectPredictions(
  evaluation: EvaluationSet,
  run: EvaluationRun,
  runtime: OfflineSimilarityRuntime,
  eventSink?: EvaluationEventSink,
): {
  predictions: Map<string, EvaluationPrediction>;
  margins: Map<string, number[]>;
  blockers: Set<EvaluationBlocker>;
} {
  const predictions = new Map<string, EvaluationPrediction>();
  const margins = new Map<string, number[]>();
  const blockers = new Set<EvaluationBlocker>();
  const selected = new Map(
    evaluation.cases.filter(entry => entry.split === run.split).map(entry => [entry.case_id, entry]),
  );

  if (
    run.set_sha256 !== deriveEvaluationDocumentSha256(evaluation)
    || run.config_sha256 !== runtime.configSha256
    || formatEvaluationCanonicalJson(run.model) !== formatEvaluationCanonicalJson(runtime.modelRef)
    || run.prompt_digest !== runtime.stamp.prompt_digest
    || run.grammar_digest !== runtime.stamp.grammar_digest
    || run.judge_policy_version !== runtime.stamp.judge_policy_version
    || run.envelope_sha256 !== runtime.envelopeSha256
  ) {
    return { predictions, margins, blockers: new Set(["provenance_mismatch"]) };
  }

  const runCaseIds = new Set(run.cases.map(entry => entry.case_id));
  if (runCaseIds.size !== selected.size || [...selected.keys()].some(id => !runCaseIds.has(id))) {
    blockers.add("incomplete_capture");
    if (run.cases.some(entry => !selected.has(entry.case_id))) {
      blockers.add("provenance_mismatch");
    }
  }
  if (run.state !== "captured") {
    blockers.add("incomplete_capture");
  }

  for (const row of run.cases) {
    const caseEntry = selected.get(row.case_id);
    if (caseEntry === undefined || row.input_sha256 !== caseEntry.input_sha256) {
      blockers.add("provenance_mismatch");
      continue;
    }
    if (row.forward === null || row.reverse === null) {
      blockers.add("incomplete_capture");
      continue;
    }
    let matches = false;
    try {
      matches = readingMatchesPolicy(row.forward, caseEntry, false, runtime)
        && readingMatchesPolicy(row.reverse, caseEntry, true, runtime);
    } catch {
      matches = false;
    }
    if (!matches) {
      emitEvaluationEvent({
        event: "evaluation-evidence-refused",
        scope: "capture",
        case_id: caseEntry.case_id,
        reason: "provenance_mismatch",
      }, "WARNING", eventSink);
      blockers.add("provenance_mismatch");
      continue;
    }
    const prediction: EvaluationPrediction = row.forward.verdict === null || row.reverse.verdict === null
      ? "REFUSED"
      : row.forward.verdict !== row.reverse.verdict
        ? "DISAGREE"
        : row.forward.verdict;
    predictions.set(caseEntry.case_id, prediction);
    const caseMargins: number[] = [];
    if (row.forward.first_token_margin !== null) caseMargins.push(row.forward.first_token_margin);
    if (row.reverse.first_token_margin !== null) caseMargins.push(row.reverse.first_token_margin);
    margins.set(caseEntry.case_id, caseMargins);
  }
  return { predictions, margins, blockers };
}

function createSeededRng(seed: number): (bound: number) => number {
  const digest = deriveEvaluationTextDigest(`evaluation-bootstrap:${seed}`);
  let a = Number.parseInt(digest.slice(0, 8), 16) >>> 0;
  let b = Number.parseInt(digest.slice(8, 16), 16) >>> 0;
  let c = Number.parseInt(digest.slice(16, 24), 16) >>> 0;
  let d = Number.parseInt(digest.slice(24, 32), 16) >>> 0;
  const nextUint32 = (): number => {
    const t = (((a + b) | 0) + d) >>> 0;
    d = (d + 1) >>> 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) >>> 0;
    c = ((c << 21) | (c >>> 11)) >>> 0;
    c = (c + t) >>> 0;
    return t;
  };
  for (let warmup = 0; warmup < 12; warmup++) nextUint32();
  return (bound: number): number => {
    if (bound <= 1) return 0;
    const limit = Math.floor(0x1_0000_0000 / bound) * bound;
    let candidate = nextUint32();
    while (candidate >= limit) candidate = nextUint32();
    return candidate % bound;
  };
}

function linearQuantile(sortedValues: readonly number[], probability: number): number {
  const n = sortedValues.length;
  if (n === 0) return Number.NaN;
  if (n === 1) return sortedValues[0]!;
  const position = Math.min(Math.max(probability, 0), 1) * (n - 1);
  const lowerIndex = Math.floor(position);
  const upperIndex = Math.ceil(position);
  if (lowerIndex === upperIndex) return sortedValues[lowerIndex]!;
  const weight = position - lowerIndex;
  return sortedValues[lowerIndex]! + weight * (sortedValues[upperIndex]! - sortedValues[lowerIndex]!);
}

function computePrecisionRecallVector(
  gold: readonly SameStoryVerdict[],
  predicted: readonly EvaluationPrediction[],
): number[] {
  const precision: number[] = [];
  const recall: number[] = [];
  for (const verdict of SAME_STORY_VERDICTS) {
    let correct = 0;
    let predTotal = 0;
    let goldTotal = 0;
    for (let index = 0; index < gold.length; index++) {
      const isGold = gold[index] === verdict;
      const isPred = predicted[index] === verdict;
      if (isGold) goldTotal += 1;
      if (isPred) predTotal += 1;
      if (isGold && isPred) correct += 1;
    }
    precision.push(predTotal > 0 ? correct / predTotal : Number.NaN);
    recall.push(goldTotal > 0 ? correct / goldTotal : Number.NaN);
  }
  return [...precision, ...recall];
}

function computeStreamClassMetrics(
  cases: readonly EvaluationCase[],
  labels: ReadonlyMap<string, SameStoryVerdict>,
  predictions: ReadonlyMap<string, EvaluationPrediction>,
  tuning: ContentSimilarityEvaluationConfig,
  blocked: boolean,
): Record<SameStoryVerdict, EvaluationClassMetrics> {
  const groups = [...new Set(cases.map(entry => entry.group_id))].sort(compareText);
  const gold = blocked ? [] : cases.map(entry => labels.get(entry.case_id)!);
  const predicted = blocked ? [] : cases.map(entry => predictions.get(entry.case_id)!);
  const pointValues = cases.length > 0 && !blocked
    ? computePrecisionRecallVector(gold, predicted)
    : Array.from({ length: RATE_COUNT }, () => Number.NaN);

  let lowerBounds: number[] | null = null;
  let upperBounds: number[] | null = null;
  let allDefined: boolean[] | null = null;

  if (!blocked && groups.length >= 2 && tuning.resamples >= 2) {
    const membersByGroup = groups.map(group =>
      cases.flatMap((entry, index) => (entry.group_id === group ? [index] : [])),
    );
    const rng = createSeededRng(tuning.resample_seed);
    const distributions = Array.from({ length: RATE_COUNT }, () => [] as number[]);
    allDefined = Array.from({ length: RATE_COUNT }, () => true);

    for (let sampleIndex = 0; sampleIndex < tuning.resamples; sampleIndex++) {
      const sampleGold: SameStoryVerdict[] = [];
      const samplePred: EvaluationPrediction[] = [];
      for (let pick = 0; pick < groups.length; pick++) {
        const chosenGroup = rng(groups.length);
        for (const memberIndex of membersByGroup[chosenGroup]!) {
          sampleGold.push(gold[memberIndex]!);
          samplePred.push(predicted[memberIndex]!);
        }
      }
      const sampleRates = computePrecisionRecallVector(sampleGold, samplePred);
      for (let pos = 0; pos < RATE_COUNT; pos++) {
        const rate = sampleRates[pos]!;
        if (!Number.isFinite(rate)) {
          allDefined[pos] = false;
          distributions[pos]!.push(0);
        } else {
          distributions[pos]!.push(rate);
        }
      }
    }

    const alpha = 1 - tuning.confidence_level;
    lowerBounds = [];
    upperBounds = [];
    for (let pos = 0; pos < RATE_COUNT; pos++) {
      const sorted = [...distributions[pos]!].sort((a, b) => a - b);
      lowerBounds.push(Math.min(Math.max(linearQuantile(sorted, alpha / 2), 0), 1));
      upperBounds.push(Math.min(Math.max(linearQuantile(sorted, 1 - alpha / 2), 0), 1));
    }
  }

  const result = {} as Record<SameStoryVerdict, EvaluationClassMetrics>;
  for (const [index, verdict] of SAME_STORY_VERDICTS.entries()) {
    const fields: Record<string, number | IntervalReason | null> = {};
    for (const [metricName, position] of [["precision", index], ["recall", index + SAME_STORY_VERDICTS.length]] as const) {
      const rawValue = pointValues[position]!;
      const finiteValue = Number.isFinite(rawValue) ? rawValue : null;
      fields[metricName] = finiteValue;
      fields[`${metricName}_lower`] = null;
      fields[`${metricName}_upper`] = null;
      let reason: IntervalReason | null = null;
      const denominatorGroups = new Set(
        cases
          .filter(entry => (metricName === "precision"
            ? predictions.get(entry.case_id) === verdict
            : labels.get(entry.case_id) === verdict))
          .map(entry => entry.group_id),
      );
      if (blocked) {
        reason = "blocked";
      } else if (finiteValue === null) {
        reason = "zero_denominator";
      } else if (denominatorGroups.size < 2) {
        reason = "insufficient_groups";
      } else if (lowerBounds === null || upperBounds === null || allDefined === null || !allDefined[position]) {
        reason = "undefined_resamples";
      } else {
        fields[`${metricName}_lower`] = lowerBounds[position]!;
        fields[`${metricName}_upper`] = upperBounds[position]!;
      }
      fields[`${metricName}_interval_reason`] = reason;
    }
    result[verdict] = EvaluationClassMetricsSchema.parse(fields);
  }
  return result;
}

function buildStreamReport(input: {
  cases: readonly EvaluationCase[];
  stream: EvaluationStream;
  labels: ReadonlyMap<string, SameStoryVerdict>;
  predictions: ReadonlyMap<string, EvaluationPrediction>;
  margins: ReadonlyMap<string, number[]>;
  tuning: ContentSimilarityEvaluationConfig;
  blocked: boolean;
}): EvaluationStreamReport {
  const goldCounts: Record<SameStoryVerdict, number> = { YES: 0, NO: 0, UNCLEAR: 0 };
  const predictionCounts: Record<EvaluationPrediction, number> = {
    YES: 0,
    NO: 0,
    UNCLEAR: 0,
    DISAGREE: 0,
    REFUSED: 0,
  };
  const confusion: Record<SameStoryVerdict, Record<EvaluationPrediction, number>> = {
    YES: { YES: 0, NO: 0, UNCLEAR: 0, DISAGREE: 0, REFUSED: 0 },
    NO: { YES: 0, NO: 0, UNCLEAR: 0, DISAGREE: 0, REFUSED: 0 },
    UNCLEAR: { YES: 0, NO: 0, UNCLEAR: 0, DISAGREE: 0, REFUSED: 0 },
  };

  for (const entry of input.cases) {
    const gold = input.labels.get(entry.case_id);
    const pred = input.predictions.get(entry.case_id);
    if (gold !== undefined) goldCounts[gold] += 1;
    if (pred !== undefined) predictionCounts[pred] += 1;
    if (gold !== undefined && pred !== undefined) {
      confusion[gold][pred] += 1;
    }
  }

  let marginDiagnostics: Record<EvaluationPrediction, number | null> | null = null;
  if (!input.blocked) {
    marginDiagnostics = { YES: null, NO: null, UNCLEAR: null, DISAGREE: null, REFUSED: null };
    for (const outcome of EVALUATION_PREDICTIONS) {
      const values = input.cases
        .filter(entry => input.predictions.get(entry.case_id) === outcome)
        .flatMap(entry => input.margins.get(entry.case_id) ?? []);
      marginDiagnostics[outcome] = values.length > 0
        ? values.reduce((sum, value) => sum + value, 0) / values.length
        : null;
    }
  }

  return EvaluationStreamReportSchema.parse({
    stream: input.stream,
    case_count: input.cases.length,
    group_count: new Set(input.cases.map(entry => entry.group_id)).size,
    qualified_label_count: SAME_STORY_VERDICTS.reduce((sum, word) => sum + goldCounts[word], 0),
    gold_counts: goldCounts,
    prediction_counts: predictionCounts,
    confusion,
    valid_agreement_count: SAME_STORY_VERDICTS.reduce((sum, word) => sum + predictionCounts[word], 0),
    unclear_count: predictionCounts.UNCLEAR,
    refusal_count: predictionCounts.REFUSED,
    disagreement_count: predictionCounts.DISAGREE,
    class_metrics: computeStreamClassMetrics(input.cases, input.labels, input.predictions, input.tuning, input.blocked),
    margin_diagnostics: marginDiagnostics,
  });
}

export function scoreSimilarityEvaluation(input: {
  evaluation: EvaluationSet;
  labels: EvaluationLabels | null;
  run: EvaluationRun;
  runtime: OfflineSimilarityRuntime;
  tuning: ContentSimilarityEvaluationConfig;
  eventSink?: EvaluationEventSink;
}): EvaluationReport {
  const reportSettings = ContentSimilarityEvaluationConfigSchema.parse({ ...input.tuning });
  const blockers = new Set<EvaluationBlocker>();
  try {
    validateEvaluationSetInputs(input.evaluation, { maxCases: reportSettings.max_cases });
  } catch {
    emitEvaluationEvent({
      event: "evaluation-evidence-refused",
      scope: "set",
      reason: "provenance_mismatch",
    }, "WARNING", input.eventSink);
    blockers.add("provenance_mismatch");
  }
  const { qualified, blockers: labelErrors } = collectQualifiedLabels(input.evaluation, input.labels);
  const { predictions, margins, blockers: captureErrors } = collectPredictions(
    input.evaluation,
    input.run,
    input.runtime,
    input.eventSink,
  );
  const selected = input.evaluation.cases.filter(entry => entry.split === input.run.split);
  for (const blocker of labelErrors) blockers.add(blocker);
  for (const blocker of captureErrors) blockers.add(blocker);
  for (const blocker of collectLabelBlockers(selected, input.labels)) blockers.add(blocker);
  if (selected.length === 0) blockers.add("incomplete_capture");

  const sortedBlockers = [...blockers].sort(compareText);
  const isBlocked = sortedBlockers.length > 0;

  return EvaluationReportSchema.parse({
    version: EVALUATION_REPORT_VERSION,
    set_sha256: deriveEvaluationDocumentSha256(input.evaluation),
    labels_sha256: input.labels !== null
      ? deriveEvaluationDocumentSha256(input.labels)
      : deriveEvaluationTextDigest(formatEvaluationCanonicalJson(null)),
    run_sha256: deriveEvaluationDocumentSha256(input.run),
    report_settings: reportSettings,
    state: isBlocked ? "blocked" : "measured",
    blockers: sortedBlockers,
    streams: STREAMS.map(stream => buildStreamReport({
      cases: selected.filter(entry => entry.stream === stream),
      stream,
      labels: qualified,
      predictions,
      margins,
      tuning: reportSettings,
      blocked: isBlocked,
    })),
  });
}

export async function scoreSimilarityEvaluationFiles(input: {
  setPath: string;
  labelsPath?: string | null;
  runPath: string;
  outputRoot: string;
  configDir?: string;
  repoRoot?: string;
  eventSink?: EvaluationEventSink;
}): Promise<{ report: EvaluationReport; path: string }> {
  const configDir = input.configDir ?? DEFAULT_CONFIG_DIR;
  const repoRoot = input.repoRoot ?? REPO_ROOT;
  const [tuning, setBytes, runBytes, labelBytes] = await Promise.all([
    loadSimilarityEvaluationTuning(configDir),
    readFile(resolve(input.setPath)),
    readFile(resolve(input.runPath)),
    input.labelsPath ? readFile(resolve(input.labelsPath)) : Promise.resolve(null),
  ]);
  const evaluation = EvaluationSetSchema.parse(JSON.parse(decodeUtf8(setBytes)));
  const labels = labelBytes === null ? null : EvaluationLabelsSchema.parse(JSON.parse(decodeUtf8(labelBytes)));
  const run = EvaluationRunSchema.parse(JSON.parse(decodeUtf8(runBytes)));
  const runtime = await loadOfflineSimilarityRuntime(configDir, { repoRoot, recorded: run.model });
  const report = scoreSimilarityEvaluation({
    evaluation,
    labels,
    run,
    runtime,
    tuning,
    ...(input.eventSink ? { eventSink: input.eventSink } : {}),
  });
  const outputPath = resolvePrivateEvaluationOutput(
    input.outputRoot,
    `report-${deriveEvaluationDocumentSha256(report)}.json`,
    repoRoot,
  );
  await mkdir(dirname(outputPath), { recursive: true });
  await writeAtomically(outputPath, Buffer.from(formatEvaluationCanonicalJson(report), "utf8"));
  return { report, path: outputPath };
}
