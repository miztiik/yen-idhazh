/** What did each judge answer on each case, in whatever result files exist? */
import { z } from "zod";
import { MatrixVerdictSchema, type MatrixInput, type MatrixReading, type MatrixResult } from "./declare-canary-matrix";

export type Verdict = z.infer<typeof MatrixVerdictSchema>;
export type AnswerState = "pending" | "accepted" | "refused" | "timeout" | "transport_error";
export type Answer = { state: AnswerState; verdict: Verdict | null; reason: string | null; seconds: number | null };

const RefusedReply = z.object({ verdict: MatrixVerdictSchema, reason: z.string().optional() });
export const NOT_READ: Answer = { state: "pending", verdict: null, reason: null, seconds: null };

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

/** A refused reason still leaves its verdict, which the model writes first, in the answer text. */
export function readAnswer(reading: MatrixReading): Answer {
  if (reading.state === "not_started") return NOT_READ;
  const seconds = reading.wall_ms / 1000;
  if (reading.state === "accepted") return { state: "accepted", verdict: reading.verdict, reason: reading.reason, seconds };
  if (reading.state !== "invalid") return { state: reading.state, verdict: null, reason: null, seconds };
  const reply = RefusedReply.safeParse(parseJson(reading.answer));
  return { state: "refused", verdict: reply.data?.verdict ?? null, reason: reply.data?.reason ?? null, seconds };
}

/** Each case's answers in the models' declared order, pending where no result file holds one. */
export function readAnswers(input: MatrixInput, results: readonly MatrixResult[]): Map<string, Answer[]> {
  const readings = new Map(results.flatMap(result =>
    result.slots.map(slot => [`${slot.model}:${slot.case_id}`, slot.reading] as const)));
  return new Map(input.cases.map(one => [one.id, input.settings.models.map(model => {
    const reading = readings.get(`${model.key}:${one.id}`);
    return reading ? readAnswer(reading) : NOT_READ;
  })]));
}
