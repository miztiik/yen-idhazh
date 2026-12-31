/** How are one model's slice of pairs asked one at a time, and saved after each, until the capture deadline? */
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { askMatrixPair, type MatrixClient } from "./ask-matrix-pair";
import {
  MATRIX_VERSION, type MatrixCase, type MatrixInput, type MatrixReading, type MatrixResult,
} from "./declare-canary-matrix";
import { streamedReplyLog } from "./log-streamed-reply";
import { admitMatrixResult, matrixInputDigest, matrixSchedule } from "./read-canary-matrix";
import { matrixJson, writeMatrixFile } from "./stage-canary-matrix-cli";

const shortId = (id: string) => /^[0-9a-f]{64}$/u.test(id) ? id.slice(0, 12) : id;

function describeReading(reading: Exclude<MatrixReading, { state: "not_started" }>) {
  const outcome = reading.state === "accepted" ? `verdict=${reading.verdict} reason=${reading.reason}`
    : reading.state === "invalid" ? `refusal=${reading.refusal}`
    : reading.state === "transport_error" ? `failure=${reading.failure}` : "";
  return `state=${reading.state} wall_s=${(reading.wall_ms / 1000).toFixed(1)} finish=${reading.finish ?? "none"} `
    + `tokens=${reading.prompt_tokens ?? "?"}+${reading.completion_tokens ?? "?"} ${outcome}`;
}

export type MatrixSliceRun = {
  input: MatrixInput; model: string; slice: number; host: MatrixResult["host"]; runId: string; attempt: number;
};

/** The fields every result holds, whatever served it, with every slot not yet read. */
export function startMatrixResult({ input, model, slice, host, runId, attempt }: MatrixSliceRun) {
  return {
    version: MATRIX_VERSION, input_sha256: matrixInputDigest(input), git_sha: input.git_sha,
    run_id: runId, attempt, model, slice, slices: input.slices, host, runner_image: process.env.ImageVersion ?? null,
    reasoning: input.settings.reasoning, reason_max_chars: input.settings.reason_max_chars, proof: "not_run" as const,
    slots: matrixSchedule(input, slice).map(one => ({
      model, case_id: one.id, cohort: one.cohort, reading_order: one.reading_order, host: host.cpu_model,
      reading: { state: "not_started" as const },
    })),
  };
}

export const saveMatrixResult = (input: MatrixInput, output: string, result: MatrixResult) => () =>
  writeMatrixFile(output, `${result.model}-slice-${result.slice}.json`, matrixJson(admitMatrixResult(input, result)));

export async function captureMatrixSlice<Request>(run: {
  client: MatrixClient<Request>; buildRequest: (one: MatrixCase) => Request; input: MatrixInput; result: MatrixResult;
  timeoutMs: number; deadline: AbortSignal; save: () => Promise<void>;
}) {
  const { client, buildRequest, input, result, timeoutMs, deadline, save } = run;
  const { model, slice } = result;
  const cases = matrixSchedule(input, slice);
  const started = performance.now();
  for (const [index, one] of cases.entries()) {
    if (deadline.aborted) break;
    const log = streamedReplyLog(`${model} ${shortId(one.id)}`);
    log.note("reading", `${index + 1}/${cases.length} case=${one.id} order=${one.reading_order}`);
    const reading = await askMatrixPair(client, buildRequest(one), {
      maxChars: input.settings.reason_max_chars, timeoutMs, signal: deadline, log,
    });
    result.slots[index]!.reading = reading;
    await save();
    const minutesLeft = (performance.now() - started) / (index + 1) * (cases.length - index - 1) / 60_000;
    log.note("reply", `${describeReading(reading)}; about ${minutesLeft.toFixed(0)} min left in this slice`);
    writeEventLine({ event: "canary_matrix_reading", model, slice, case_id: one.id, state: reading.state, wall_ms: reading.wall_ms });
  }
  return result;
}
