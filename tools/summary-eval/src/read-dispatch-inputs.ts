/** How do exact texts and scorer or model controls enter from the bounded workflow dispatch event? */
import { z } from "zod";
import { textSha256, WorkflowError } from "./contracts/summary-eval-artifacts.schema";
import { SourceModeSchema } from "./contracts/unieval-wire.schema";
import { NonblankTextSchema } from "./contracts/workflow-settings.schema";
import type { WorkflowSettings } from "./contracts/workflow-settings.schema";
import { readBoundedFileBytes } from "./write-atomic-result";

export const ManualInputsSchema = z.strictObject({
  source_text: NonblankTextSchema,
  reference_summary_text: NonblankTextSchema.optional(),
  evaluate_relevance: z.boolean().default(false),
  consistency_source_mode: SourceModeSchema.optional(),
  models_file: z.string().default(""),
});

export interface ManualInputs extends z.infer<typeof ManualInputsSchema> {
  readonly reference_summary_sha256: string | null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function parseManualEventObject(
  event: unknown,
  maxInputBytes: number,
): ManualInputs {
  if (!isPlainRecord(event) || !isPlainRecord(event.inputs)) {
    throw new WorkflowError("INPUT_INVALID", "input");
  }
  const supplied: Record<string, unknown> = { ...event.inputs };
  if (supplied.reference_summary_text === "") {
    delete supplied.reference_summary_text;
  }
  if (supplied.consistency_source_mode === "") {
    delete supplied.consistency_source_mode;
  }
  if ("evaluate_relevance" in supplied) {
    const flag = supplied.evaluate_relevance;
    if (typeof flag === "boolean") {
      // Keep strict boolean as supplied.
    } else if (flag === "true" || flag === "false") {
      supplied.evaluate_relevance = flag === "true";
    } else {
      throw new WorkflowError("INPUT_INVALID", "input");
    }
  }
  const parsed = ManualInputsSchema.safeParse(supplied);
  if (!parsed.success) {
    throw new WorkflowError("INPUT_INVALID", "input");
  }
  const serializedInputs: Record<string, unknown> = {
    source_text: parsed.data.source_text,
    ...(parsed.data.reference_summary_text === undefined
      ? {}
      : { reference_summary_text: parsed.data.reference_summary_text }),
    evaluate_relevance: parsed.data.evaluate_relevance,
    ...(parsed.data.consistency_source_mode === undefined
      ? {}
      : { consistency_source_mode: parsed.data.consistency_source_mode }),
    models_file: parsed.data.models_file,
  };
  if (Buffer.byteLength(JSON.stringify(serializedInputs), "utf8") > maxInputBytes) {
    throw new WorkflowError("INPUT_TOO_LARGE", "input");
  }
  return {
    ...parsed.data,
    reference_summary_sha256: parsed.data.reference_summary_text === undefined
      ? null
      : textSha256(parsed.data.reference_summary_text),
  };
}

export function readManualInputs(
  settings: WorkflowSettings,
  env: Readonly<Record<string, string | undefined>> = process.env,
): ManualInputs {
  const eventPath = env.GITHUB_EVENT_PATH;
  if (!eventPath) {
    throw new WorkflowError("INPUT_INVALID", "input");
  }
  const allowance = settings.max_input_bytes + settings.event_envelope_bytes;
  const bytes = readBoundedFileBytes(eventPath, allowance, {
    phase: "input",
    tooLargeCode: "INPUT_TOO_LARGE",
  });
  let event: unknown;
  try {
    event = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new WorkflowError("INPUT_INVALID", "input");
  }
  return parseManualEventObject(event, settings.max_input_bytes);
}
