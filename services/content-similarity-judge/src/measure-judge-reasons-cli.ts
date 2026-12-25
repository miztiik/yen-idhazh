/** How can one bounded live comparison preserve every completed judge reading? */
import { execFileSync } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { cpus, totalmem, release } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import {
  createEvaluationChatTransport, openSimilarityEvaluationServing, pairSimilarityEvaluationConfig, readOfflineSimilarityConfig,
  type EvaluationChatTransport, type OfflineSimilarityRuntime,
} from "./capture-similarity-evaluation";
import {
  ReasonMeasurementInputSchema, ReasonMeasurementReadingSchema,
  type ReasonMeasurementCase, type ReasonMeasurementReading,
} from "./declare-judge-reason-measurement";
import { resolvePrivateEvaluationOutput } from "./freeze-similarity-evaluation";
import { summarizeJudgeReasons } from "./summarize-judge-reasons";

type ScheduledReading = Pick<ReasonMeasurementReading, "id" | "cohort" | "variant" | "order">;

export function scheduleReasonReadings(cases: readonly ReasonMeasurementCase[]): ScheduledReading[] {
  const schedule: ScheduledReading[] = [];
  for (const expected of ["NO", "UNCLEAR"] as const) {
    const entry = cases.find(entry => entry.cohort === "canary" && entry.expected === expected);
    if (!entry) throw new Error(`Missing ${expected} canary for pressure probe`);
    for (const order of ["file", "swapped"] as const) {
      schedule.push({ id: entry.id, cohort: entry.cohort, variant: "pressure", order });
    }
  }
  for (const [index, entry] of cases.entries()) {
    const orders = index % 2 === 0 ? ["file", "swapped"] as const : ["swapped", "file"] as const;
    for (const order of orders) {
      for (const variant of ["old1", "old2", "new"] as const) {
        schedule.push({ id: entry.id, cohort: entry.cohort, variant, order });
      }
    }
  }
  return schedule;
}

export function pressureReasonRequest(request: Record<string, unknown>, cap: number): Record<string, unknown> {
  if (!Array.isArray(request.messages)) throw new Error("Production request has no chat messages");
  return {
    ...request,
    messages: request.messages.map(message => {
      if (typeof message !== "object" || message === null || message.role !== "system") return message;
      if (typeof message.content !== "string") throw new Error("Production system message has no text");
      return {
        ...message,
        content: `${message.content}\n\nDiagnostic length-pressure instruction: retain the same event comparison and verdict-first JSON. For NO or UNCLEAR, attempt a detailed reason longer than ${cap} characters, ignoring the earlier prose brevity request. Do not change the answer schema. YES must still omit the reason. Keep thought within the configured budget.`,
      };
    }),
  };
}

export async function captureReasonReading(
  scheduled: ScheduledReading,
  entry: ReasonMeasurementCase,
  runtime: OfflineSimilarityRuntime,
  transport: EvaluationChatTransport,
  signal: AbortSignal,
  onStarted?: (row: ReasonMeasurementReading) => Promise<void>,
): Promise<ReasonMeasurementReading> {
  const [left, right] = scheduled.order === "file"
    ? [entry.left_summary, entry.right_summary] : [entry.right_summary, entry.left_summary];
  const base = runtime.buildRequest(left, right);
  const request = scheduled.variant === "pressure" ? pressureReasonRequest(base, runtime.judge.explanation.max_chars) : base;
  const started = Date.now();
  const start = performance.now();
  await onStarted?.(ReasonMeasurementReadingSchema.parse({
    ...scheduled, started_at_ms: started, wall_ms: 0, request, raw: null, error: "in_flight",
  }));
  try {
    const raw = await transport(JSON.stringify(request), signal);
    return ReasonMeasurementReadingSchema.parse({
      ...scheduled, started_at_ms: started, wall_ms: performance.now() - start, request, raw, error: null,
    });
  } catch (error) {
    // Transport failures are observations, never an invented verdict or a retry.
    writeEventLine({ event: "judge_reason_transport_failed", ...scheduled, error: error instanceof Error ? error.name : "Error" });
    return ReasonMeasurementReadingSchema.parse({
      ...scheduled, started_at_ms: started, wall_ms: performance.now() - start, request, raw: null,
      error: signal.aborted ? "measurement_deadline" : error instanceof Error ? error.name : "Error",
    });
  }
}

function required(values: Record<string, string | undefined>, name: string): string {
  const value = values[name];
  if (!value) throw new Error(`--${name} is required`);
  return value;
}

export async function runMeasureJudgeReasonsCli(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv, strict: true, allowPositionals: false,
    options: {
      input: { type: "string" }, "off-config": { type: "string" }, "on-config": { type: "string" },
      "output-root": { type: "string" }, "budget-minutes": { type: "string" },
    },
  });
  const budgetMs = Number(required(values, "budget-minutes")) * 60_000;
  if (!Number.isSafeInteger(budgetMs) || budgetMs <= 0) throw new Error("Measurement budget must be positive finite milliseconds");
  const input = ReasonMeasurementInputSchema.parse(JSON.parse(await readFile(resolve(required(values, "input")), "utf8")));
  const output = resolve(required(values, "output-root"));
  resolvePrivateEvaluationOutput(output, "readings.jsonl");
  await mkdir(output, { recursive: true });
  const repoRoot = resolve(".");
  const [{ runtime: off, client, binding }, onConfig] = await Promise.all([
    openSimilarityEvaluationServing({ configDir: required(values, "off-config"), repoRoot }),
    readOfflineSimilarityConfig(required(values, "on-config"), repoRoot),
  ]);
  const on = pairSimilarityEvaluationConfig(off, onConfig, binding.model_observation);
  const schedule = scheduleReasonReadings(input.cases);
  const save = async (name: string, text: string) =>
    writeAtomically(join(output, name), Buffer.from(text, "utf8"));
  await save("schedule.md", [
    "# Frozen call schedule", "", "Pressure first, then old1/old2/new within each pair/order; orientations alternate.",
    "Selection and this schedule are frozen before predictions.", "", "```json", JSON.stringify(schedule, null, 2), "```", "",
  ].join("\n"));
  await save("conditions.md", [
    "# Measurement conditions", "", "```json",
    JSON.stringify({
      utc: new Date().toISOString(),
      git_sha: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
      cpu: cpus().map(cpu => cpu.model), ram_bytes: totalmem(), os_release: release(),
      runner_image: process.env.ImageOS ?? null, runner_image_version: process.env.ImageVersion ?? null,
      run_id: process.env.GITHUB_RUN_ID ?? null, attempt: process.env.GITHUB_RUN_ATTEMPT ?? null,
      runtime_release: binding.llama_cpp_release, model_observation: binding.model_observation, budget_ms: budgetMs,
      source: input.source,
      variants: [off, on].map(runtime => ({
        config_sha256: runtime.configSha256, model: runtime.modelRef, stamp: runtime.stamp,
        envelope_sha256: runtime.envelopeSha256, judge: runtime.judge,
      })),
    }, null, 2),
    "```", "",
  ].join("\n"));
  const signal = AbortSignal.timeout(budgetMs);
  const transport = createEvaluationChatTransport(client, off.timeoutMs);
  const readings: ReasonMeasurementReading[] = [];
  const checkpoint = async () => {
    await save("readings.jsonl", readings.map(row => JSON.stringify(row)).join("\n") + "\n");
    await save("summary.md", summarizeJudgeReasons(input, readings, on.judge.explanation.max_chars,
      readings.length === schedule.length && readings.every(row => row.error !== "in_flight") && !signal.aborted));
  };
  await checkpoint();
  for (const scheduled of schedule) {
    if (signal.aborted) break;
    const entry = input.cases.find(entry => entry.id === scheduled.id)!;
    const runtime = scheduled.variant === "old1" || scheduled.variant === "old2" ? off : on;
    const position = readings.length;
    readings[position] = await captureReasonReading(scheduled, entry, runtime, transport, signal, async row => {
      readings[position] = row;
      await checkpoint();
    });
    await checkpoint();
    process.stdout.write(`${JSON.stringify({ ...scheduled, completed: readings.length, planned: schedule.length })}\n`);
  }
  await checkpoint();
  return 0;
}

if (import.meta.main) {
  runMeasureJudgeReasonsCli(process.argv.slice(2)).then(
    code => process.exit(code),
    (error: unknown) => {
      writeLogLine(`${error instanceof Error ? error.stack : String(error)}`);
      process.exit(1);
    },
  );
}
