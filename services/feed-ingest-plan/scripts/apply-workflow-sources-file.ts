/** Which sources file does this workflow invocation plan over, and does it satisfy the sources contract? */
import { resolve } from "node:path";
import { z } from "zod";
import { PlanError } from "../src/api/plan-error";
import { RelativePathSchema } from "../src/config/service-settings";
import type { ServiceSettings } from "../src/config/service-settings";
import { parseSources } from "../src/harvest-feeds/load-harvest-inputs";

const WorkflowSourcesFileSchema = z.object({ SOURCES_FILE: RelativePathSchema.optional() });

export async function applyWorkflowSourcesFile(
  settings: ServiceSettings, root: string, environment: Record<string, string | undefined>,
): Promise<ServiceSettings> {
  const { SOURCES_FILE: path } = WorkflowSourcesFileSchema.parse(environment);
  if (path === undefined) return settings;
  try { parseSources(await Bun.file(resolve(root, path)).json()); }
  catch (error) {
    throw new PlanError("INVALID_INPUT", `SOURCES_FILE ${path} is missing or is not a valid sources file`,
      "sources_file", { cause: error });
  }
  return { ...settings, inputs: { ...settings.inputs, sources: path } };
}
