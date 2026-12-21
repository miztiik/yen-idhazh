/** How is one caller-defined or taxonomy-default GLiNER classification request collected? */
import { join } from "node:path";
import { ZodError } from "zod";
import type { Outcome } from "./collect-operations";
import { sendNativeRequest } from "./collect-results";
import type { CallerSettings } from "./contracts/caller-settings.schema";
import type { DispatchInputs } from "./contracts/dispatch-inputs.schema";
import {
  GLINER_ANALYZE_PATH,
  GlinerAnalyzeRequestSchema,
  GlinerAnalyzeResultSchema,
  GlinerErrorResultSchema,
  validateGlinerAnalysisResults,
} from "./contracts/gliner-wire.schema";
import { loadDefaultClassificationTasks } from "./contracts/taxonomy-tasks.schema";
import { readClassificationTasks } from "./render-classifications";

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

export async function collectClassifications(
  baseUrl: string,
  inputs: DispatchInputs,
  root: string,
  outputDirectory: string,
  settings: CallerSettings,
  requestTimeoutMs?: number,
): Promise<Outcome> {
  let wireRequest: Record<string, unknown>;
  let parsedRequest: ReturnType<typeof GlinerAnalyzeRequestSchema.parse>;
  try {
    const rawTasks: unknown = inputs.classification_tasks.trim().length > 0
      ? JSON.parse(inputs.classification_tasks)
      : loadDefaultClassificationTasks(root);
    const tasks = readClassificationTasks(rawTasks);
    wireRequest = {
      text: inputs.text,
      include_confidence: settings.include_confidence,
      include_spans: settings.include_spans,
      schema: {
        classifications: Object.entries(tasks).map(([name, task]) => ({
          task: name,
          labels: task.labels,
          multi_label: task.multi_label,
        })),
      },
    };
    parsedRequest = GlinerAnalyzeRequestSchema.parse(wireRequest);
  } catch (error) {
    if (error instanceof ZodError) {
      return {
        error: "The GLiNER classification tasks or default taxonomy failed native validation.",
      };
    }
    return {
      error:
        "The GLiNER classification tasks could not be prepared; "
        + "supply native tasks JSON or a valid default taxonomy.",
    };
  }

  try {
    const response = await sendNativeRequest(
      baseUrl,
      GLINER_ANALYZE_PATH,
      utf8Encoder.encode(JSON.stringify(wireRequest)),
      join(outputDirectory, "gliner", "classification"),
      requestTimeoutMs,
    );
    const decoded: unknown = JSON.parse(utf8Decoder.decode(response.bodyBytes));
    if (response.status === 200) {
      const wire = GlinerAnalyzeResultSchema.parse(decoded);
      const validated = validateGlinerAnalysisResults(wire.result, parsedRequest);
      return { result: validated as unknown as Record<string, unknown> };
    }
    const error = GlinerErrorResultSchema.parse(decoded);
    return { error: `${error.error.code}: ${error.error.message}` };
  } catch {
    return {
      error: "The GLiNER classification request failed or returned an invalid response.",
    };
  }
}
