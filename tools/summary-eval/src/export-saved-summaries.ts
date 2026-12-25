/** How do saved inference and summary-API event captures export validated native evaluation requests? */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { recordEventLine, writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { EvaluateFaithfulnessRequestSchema } from "./contracts/faithfulness-wire.schema";
import type { EvaluateFaithfulnessRequest } from "./contracts/faithfulness-wire.schema";
import { writeTextAtomic } from "./write-atomic-result";

export type SavedSummaryFormat = "pipeline" | "summary-api";

class SavedSummaryInputError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

interface PipelineEventsReader {
  readPipelineEvents(filePath: string): readonly unknown[];
  selectStructuredOutputs(events: readonly unknown[]): readonly {
    readonly data: { readonly result: {
      readonly input_text: string;
      readonly analytic_synthesis: string;
      readonly error_flag?: boolean;
      readonly runner_metadata: { readonly runId: string };
    } };
  }[];
}

function createNativeEvaluationRequest(source: string, summary: string): EvaluateFaithfulnessRequest {
  if (!source.trim() || !summary.trim()) {
    throw new SavedSummaryInputError("INVALID_SAVED_INFERENCE_RESULT");
  }
  return EvaluateFaithfulnessRequestSchema.parse({
    source_text: source,
    summary_text: summary,
    hhem_full: false,
    request_id: randomUUID(),
    correlation_id: randomUUID(),
  });
}

export async function readSavedSummaryRequests(
  format: SavedSummaryFormat,
  inputPath: string,
  expectedRunId?: string,
): Promise<EvaluateFaithfulnessRequest[]> {
  if (format === "summary-api") {
    const { readSummaryWorkflowEvent } = await import(
      "../../summary-generator-caller/contracts/summary-workflow.schema"
    );
    try {
      const { data } = readSummaryWorkflowEvent(JSON.parse(readFileSync(inputPath, "utf8")));
      return [createNativeEvaluationRequest(data.request.input_text, data.result.data.executive_summary)];
    } catch {
      throw new SavedSummaryInputError("INVALID_SAVED_INFERENCE_RESULT");
    }
  }
  const moduleUrl = new URL("../../ai-pipeline-experiment/read-pipeline-events.ts", import.meta.url).href;
  const reader: PipelineEventsReader = await import(moduleUrl);
  let events: ReturnType<PipelineEventsReader["selectStructuredOutputs"]>;
  try {
    events = reader.selectStructuredOutputs(reader.readPipelineEvents(inputPath));
  } catch (error) {
    const code = error instanceof Error && "code" in error && typeof error.code === "string"
      ? error.code
      : "INVALID_PIPELINE_EVENT";
    throw new SavedSummaryInputError(code);
  }
  if (events.length === 0) {
    throw new SavedSummaryInputError("MISSING_SAVED_INFERENCE_RESULT");
  }
  return events.map(event => {
    const result = event.data.result;
    if (result.error_flag || (expectedRunId !== undefined && result.runner_metadata.runId !== expectedRunId)) {
      throw new SavedSummaryInputError("INVALID_SAVED_INFERENCE_RESULT");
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
      throw new SavedSummaryInputError("INVALID_SAVED_SUMMARY_ARGUMENTS");
    }
    const count = await exportSavedSummaries(
      values.format,
      values.input,
      values.output,
      process.env.GITHUB_RUN_ID,
    );
    process.stdout.write(`${recordEventLine({ code: "SAVED_SUMMARIES_EXPORTED", count })}\n`);
  } catch (error) {
    writeEventLine({
      code: error instanceof SavedSummaryInputError ? error.code : "SAVED_SUMMARIES_INVALID",
    });
    process.exitCode = 1;
  }
}
