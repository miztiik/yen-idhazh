/** What changed between the two baseline readings and the explained reading? */
import { z } from "zod";
import { classifyChatReply } from "./capture-similarity-evaluation";
import type { ReasonMeasurementInput, ReasonMeasurementReading } from "./declare-judge-reason-measurement";
import { readChatVerdict } from "./read-chat-verdict";

const AnswerEnvelope = z.object({
  choices: z.tuple([z.object({
    finish_reason: z.string(),
    message: z.object({ content: z.string() }),
  })]),
});
const JSON_STRING = String.raw`"(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"`;
const VERDICT_FIRST = new RegExp(
  String.raw`^\s*\{\s*"verdict"\s*:\s*"(YES|NO|UNCLEAR)"\s*(?:,\s*"reason"\s*:\s*${JSON_STRING}\s*)?\}\s*$`,
);

export function inspectReasonReading(row: ReasonMeasurementReading, cap: number) {
  const explanation = { enabled: row.variant === "new" || row.variant === "pressure", max_chars: cap };
  if (row.raw === null) return { verdict: null, reason: null, tokens: null, order: false, stop: false };
  const classified = classifyChatReply(row.raw, explanation);
  let parsed: unknown;
  try { parsed = JSON.parse(row.raw); }
  catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return { verdict: null, reason: null, tokens: null, order: false, stop: false };
  }
  const envelope = AnswerEnvelope.safeParse(parsed);
  const object = z.record(z.string(), z.unknown()).safeParse(parsed);
  const reading = object.success ? readChatVerdict(object.data, explanation) : { reason: null };
  return {
    verdict: classified.verdict,
    reason: reading.reason,
    tokens: classified.usageReported ? classified.completionTokens : null,
    order: envelope.success && VERDICT_FIRST.test(envelope.data.choices[0].message.content),
    stop: envelope.success && envelope.data.choices[0].finish_reason === "stop",
  };
}

function describeNumbers(values: number[]) {
  if (!values.length) return "unknown (no paired readings)";
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
  return `n=${values.length}, mean=${(values.reduce((a, b) => a + b, 0) / values.length).toFixed(2)}, median=${median.toFixed(2)}, range=${sorted[0]!.toFixed(2)}..${sorted.at(-1)!.toFixed(2)}`;
}

export function summarizeJudgeReasons(
  input: Pick<ReasonMeasurementInput, "cases">,
  readings: readonly ReasonMeasurementReading[],
  cap: number,
  completed: boolean,
): string {
  const lines = [
    "# Judge reason measurement",
    "",
    `Capture: ${completed ? "complete" : "PARTIAL - unstarted or interrupted calls remain"}. Explanations remain disabled.`,
    "",
    "This measures configuration stability, not human accuracy or statistical equivalence.",
    "A valid short answer under pressure does not prove a native grammar cap.",
    "Native composed-grammar recognition was not measured; cap enforcement remains inconclusive.",
    "",
    "Table A - Coverage (refused includes raw replies rejected by the production reader)",
    "",
    "| ID | Cohort | Variant | Planned | Started | Responded | Valid | Refused | Failed | Unstarted |",
    "| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];
  let index = 0;
  for (const cohort of ["canary", "drawn"] as const) {
    const planned = input.cases.filter(entry => entry.cohort === cohort).length * 2;
    for (const variant of ["old1", "old2", "new"] as const) {
      const rows = readings.filter(row => row.cohort === cohort && row.variant === variant);
      const responded = rows.filter(row => row.raw !== null).length;
      const valid = rows.filter(row => inspectReasonReading(row, cap).verdict !== null).length;
      lines.push(`| A${++index} | ${cohort} | ${variant} | ${planned} | ${rows.length} | ${responded} | ${valid} | ${responded - valid} | ${rows.length - responded} | ${planned - rows.length} |`);
    }
  }
  lines.push("", "Table B - Flips on common all-three-valid ordered readings", "",
    "| ID | Cohort | Contrast | Changed / common valid | Transitions |",
    "| --- | --- | --- | --- | --- |");
  index = 0;
  for (const cohort of ["canary", "drawn"] as const) {
    for (const [left, right] of [["old1", "old2"], ["old1", "new"], ["old2", "new"]] as const) {
      let denominator = 0;
      let changed = 0;
      const transitions: Record<string, number> = {};
      for (const entry of input.cases.filter(entry => entry.cohort === cohort)) {
        for (const order of ["file", "swapped"] as const) {
          const verdicts = Object.fromEntries(["old1", "old2", "new"].map(variant => {
            const row = readings.find(row => row.id === entry.id && row.order === order && row.variant === variant);
            return [variant, row ? inspectReasonReading(row, cap).verdict : null];
          }));
          if (Object.values(verdicts).some(value => value === null)) continue;
          denominator++;
          const transition = `${verdicts[left]}->${verdicts[right]}`;
          transitions[transition] = (transitions[transition] ?? 0) + 1;
          if (verdicts[left] !== verdicts[right]) changed++;
        }
      }
      lines.push(`| B${++index} | ${cohort} | ${right} minus ${left} | ${changed} / ${denominator} | ${JSON.stringify(transitions)} |`);
    }
  }
  lines.push("", "Table C - Paired costs by baseline verdict (seconds and completion tokens)", "",
    "| ID | Cohort | Contrast | Baseline verdict | Baseline wall seconds | Added wall seconds | Baseline completion tokens | Added completion tokens |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |");
  index = 0;
  for (const cohort of ["canary", "drawn"] as const) {
    for (const [baseline, candidate] of [["old1", "old2"], ["old1", "new"], ["old2", "new"]] as const) {
      for (const verdict of ["YES", "NO", "UNCLEAR"] as const) {
        const wall: number[] = [];
        const tokens: number[] = [];
        const baselineWall: number[] = [];
        const baselineTokens: number[] = [];
        for (const row of readings.filter(row => row.cohort === cohort && row.variant === baseline)) {
          const before = inspectReasonReading(row, cap);
          const afterRow = readings.find(other => other.id === row.id && other.order === row.order && other.variant === candidate);
          if (before.verdict !== verdict || !afterRow) continue;
          const after = inspectReasonReading(afterRow, cap);
          if (after.verdict === null) continue;
          baselineWall.push(row.wall_ms / 1000);
          wall.push((afterRow.wall_ms - row.wall_ms) / 1000);
          if (before.tokens !== null && after.tokens !== null) {
            baselineTokens.push(before.tokens);
            tokens.push(after.tokens - before.tokens);
          }
        }
        lines.push(`| C${++index} | ${cohort} | ${candidate} minus ${baseline} | ${verdict} | ${describeNumbers(baselineWall)} | ${describeNumbers(wall)} | ${describeNumbers(baselineTokens)} | ${describeNumbers(tokens)} |`);
      }
    }
  }
  lines.push("", "Table D - Canary key agreement and pair-order disagreement", "",
    "| ID | Cohort | Variant | Correct / valid key readings | Disagreeing / two-valid pairs |",
    "| --- | --- | --- | --- | --- |");
  index = 0;
  for (const cohort of ["canary", "drawn"] as const) {
    for (const variant of ["old1", "old2", "new"] as const) {
      let correct = 0, keyed = 0, pairs = 0, disagreed = 0;
      for (const entry of input.cases.filter(entry => entry.cohort === cohort)) {
        const verdicts = (["file", "swapped"] as const).map(order => {
          const row = readings.find(row => row.id === entry.id && row.variant === variant && row.order === order);
          return row ? inspectReasonReading(row, cap).verdict : null;
        });
        for (const verdict of verdicts) {
          if (verdict !== null && entry.expected !== null) {
            keyed++;
            if (verdict === entry.expected) correct++;
          }
        }
        if (verdicts.every(verdict => verdict !== null)) {
          pairs++;
          if (verdicts[0] !== verdicts[1]) disagreed++;
        }
      }
      lines.push(`| D${++index} | ${cohort} | ${variant} | ${correct} / ${keyed} | ${disagreed} / ${pairs} |`);
    }
  }
  lines.push("", "## Reasons and pressure observations", "",
    `Generation cap: ${cap} decoded characters; kept notes are cleaned to printable ASCII and cut at that cap.`,
    "The production reader cleans a note after decoding; neither a long nor an odd note refuses its verdict.",
    "Pressure calls are diagnostic and excluded from production comparisons.", "", "```text");
  for (const row of readings.filter(row => row.variant === "new" || row.variant === "pressure")) {
    const reading = inspectReasonReading(row, cap);
    lines.push(JSON.stringify({
      id: row.id, variant: row.variant, order: row.order, verdict: reading.verdict,
      verdict_first: reading.order, normal_stop: reading.stop,
      reason_chars: reading.reason?.length ?? null, reason: reading.reason, error: row.error,
    }).replaceAll("`", "\\u0060"));
  }
  lines.push("```", "",
    "Fixed old1, old2, new order can bias wall-clock deltas through cache/position effects.",
    "Raw replies retain usage, cached tokens and prefill timings for inspection.",
    "Missing usage is unknown, not zero; failures still consumed their recorded wall time.",
    "Production deadline safety requires the source attempt's admitted shard clock and measured baseline; this experiment's clock is not that budget.",
    "");
  return lines.join("\n");
}
