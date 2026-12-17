/** How do saved inference and summary-API event captures export validated native evaluation requests? */
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { readCloudEvent, readTraceContext } from "@idhazh/common-contracts";
import { z } from "zod";
import { EvaluateFaithfulnessRequestSchema } from "./contracts/faithfulness-wire.schema";
import type { EvaluateFaithfulnessRequest } from "./contracts/faithfulness-wire.schema";
import { NonblankTextSchema } from "./contracts/workflow-settings.schema";
import { writeTextAtomic } from "./write-atomic-result";

export type SavedSummaryFormat = "pipeline" | "summary-api";

export class PipelineInputError extends Error {
  constructor(public readonly code: string, public readonly line?: number) {
    super(line === undefined ? code : `${code} at line ${line}`);
    this.name = "PipelineInputError";
  }
}

interface PipelineStructuredItem {
  readonly data: {
    readonly result: {
      readonly input_text: string;
      readonly analytic_synthesis: string;
      readonly error_flag?: boolean | undefined;
      readonly runner_metadata: {
        readonly runId: string;
      };
    };
  };
}

interface PipelineEventsReaderModule {
  readPipelineEvents(filePath: string): readonly unknown[];
  selectStructuredOutputs(events: readonly unknown[]): readonly PipelineStructuredItem[];
}

const SUMMARY_WORKFLOW_EVENT_TYPE = "SUMMARY_API_COMPLETED";
const SUMMARY_WORKFLOW_EVENT_SOURCE = "/workflows/summary-generator-tests";

const SavedSummaryApiDataSchema = z.strictObject({
  version: z.enum(["2026-11-06", "2026-11-07"]),
  model_name: z.string().min(1),
  request: z.strictObject({
    input_text: NonblankTextSchema,
    system_prompt: NonblankTextSchema.optional(),
  }),
  result: z.object({
    prompt_source: z.enum(["default", "override"]),
    prompt_sha256: z.string().regex(/^[a-f0-9]{64}$/),
    data: z.object({
      executive_summary: NonblankTextSchema,
    }),
  }),
  source_audit: z.record(z.string(), z.unknown()),
  input_sha256: z.string().regex(/^[a-f0-9]{64}$/),
  api_traceparent: z.string(),
  api_tracestate: z.string().optional(),
  duration_ms: z.number().finite().nonnegative(),
  classifications: z.literal("not_collected"),
  machine_readings: z.literal("not_collected"),
});

function createNativeEvaluationRequest(source: string, summary: string): EvaluateFaithfulnessRequest {
  if (!source.trim() || !summary.trim()) {
    throw new PipelineInputError("INVALID_SAVED_INFERENCE_RESULT");
  }
  return EvaluateFaithfulnessRequestSchema.parse({
    source_text: source,
    summary_text: summary,
    hhem_full: false,
    request_id: randomUUID(),
    correlation_id: randomUUID(),
  });
}

function parseSavedSummaryApiEvent(filePath: string): EvaluateFaithfulnessRequest {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    throw new PipelineInputError("INVALID_SAVED_INFERENCE_RESULT");
  }
  const event = readCloudEvent(raw, data => SavedSummaryApiDataSchema.parse(data));
  const callerTrace = readTraceContext({
    traceparent: event.traceparent,
    tracestate: event.tracestate,
  });
  const apiTrace = readTraceContext({
    traceparent: event.data.api_traceparent,
    tracestate: event.data.api_tracestate,
  });
  const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
  const expectedPromptSource = event.data.request.system_prompt === undefined ? "default" : "override";
  if (
    event.type !== SUMMARY_WORKFLOW_EVENT_TYPE
    || event.source !== SUMMARY_WORKFLOW_EVENT_SOURCE
    || !callerTrace
    || !apiTrace
    || callerTrace.traceId !== apiTrace.traceId
    || callerTrace.spanId === apiTrace.spanId
    || event.data.input_sha256 !== sha256(event.data.request.input_text)
    || event.data.result.prompt_source !== expectedPromptSource
    || (
      event.data.request.system_prompt !== undefined
      && event.data.result.prompt_sha256 !== sha256(event.data.request.system_prompt)
    )
  ) {
    throw new PipelineInputError("INVALID_SAVED_INFERENCE_RESULT");
  }
  return createNativeEvaluationRequest(
    event.data.request.input_text,
    event.data.result.data.executive_summary,
  );
}

export async function readSavedSummaryRequests(
  format: SavedSummaryFormat,
  inputPath: string,
  expectedRunId?: string,
): Promise<EvaluateFaithfulnessRequest[]> {
  if (format === "summary-api") {
    return [parseSavedSummaryApiEvent(inputPath)];
  }
  const moduleUrl = new URL("../../ai-pipeline-experiment/read-pipeline-events.ts", import.meta.url).href;
  const reader = (await import(moduleUrl)) as PipelineEventsReaderModule;
  let events: readonly PipelineStructuredItem[];
  try {
    events = reader.selectStructuredOutputs(reader.readPipelineEvents(inputPath));
  } catch (error) {
    const code = error instanceof Error && "code" in error && typeof error.code === "string"
      ? error.code
      : "INVALID_PIPELINE_EVENT";
    throw new PipelineInputError(code);
  }
  if (events.length === 0) {
    throw new PipelineInputError("MISSING_SAVED_INFERENCE_RESULT");
  }
  return events.map(event => {
    const result = event.data.result;
    if (result.error_flag || (expectedRunId !== undefined && result.runner_metadata.runId !== expectedRunId)) {
      throw new PipelineInputError("INVALID_SAVED_INFERENCE_RESULT");
    }
    return createNativeEvaluationRequest(result.input_text, result.analytic_synthesis);
  });
}

export async function exportSavedSummaries(
  format: SavedSummaryFormat,
  inputPath: string,
  outputPath: string,
  expectedRunId?: string,
): Promise<number> {
  const requests = await readSavedSummaryRequests(format, inputPath, expectedRunId);
  const content = requests.map(req => `${JSON.stringify(req)}\n`).join("");
  writeTextAtomic(outputPath, content);
  return requests.length;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({
      options: {
        format: { type: "string" },
        input: { type: "string" },
        output: { type: "string" },
      },
    });
    if ((values.format !== "pipeline" && values.format !== "summary-api") || !values.input || !values.output) {
      throw new PipelineInputError("INVALID_SAVED_SUMMARY_ARGUMENTS");
    }
    const count = await exportSavedSummaries(
      values.format,
      values.input,
      values.output,
      process.env.GITHUB_RUN_ID,
    );
    console.log(JSON.stringify({ code: "SAVED_SUMMARIES_EXPORTED", count }));
  } catch (error) {
    console.error(JSON.stringify({
      code: error instanceof PipelineInputError ? error.code : "SAVED_SUMMARIES_INVALID",
    }));
    process.exitCode = 1;
  }
}
