/** Stage the named configuration inputs and verify the preparation's preset provenance. */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { LlamaModelsFileSchema } from "@idhazh/common-contracts/schemas/llama-serving";
import { z } from "zod";
import { WorkflowError, type ModelSelection } from "./contracts/summary-eval-artifacts.schema";

const AppPointer = z.object({ models_file: LlamaModelsFileSchema });
const STAGED_FILES = [
  "idhazh.json", "hono-server.json", "llama-serving.json", "host-fingerprints.json", "host-probes.json", "ledgers.json",
] as const;

function configPath(config: string, name: string) {
  const parsed = LlamaModelsFileSchema.parse(name);
  const root = realpathSync(config);
  const target = realpathSync(join(root, parsed));
  const path = relative(root, target);
  if (!path || path === ".." || path.startsWith(`..${sep}`) || isAbsolute(path)) {
    throw new Error("The named model preset escaped configuration");
  }
  return target;
}

export function verifyEvaluationPresetSource(
  root: string, requested: string, expected: Pick<ModelSelection, "models_file" | "declaration_sha256">,
) {
  try {
    const config = join(root, "config");
    const pointer = AppPointer.parse(JSON.parse(readFileSync(join(config, "idhazh.json"), "utf8")));
    const wanted = LlamaModelsFileSchema.parse(requested.trim() || pointer.models_file);
    const digest = createHash("sha256").update(readFileSync(configPath(config, wanted))).digest("hex");
    if (expected.models_file === wanted && expected.declaration_sha256 === digest) return;
  } catch {
    throw new WorkflowError("RECEIPT_INVALID", "input");
  }
  throw new WorkflowError("RECEIPT_INVALID", "input");
}

export function stageRunConfiguration(root: string, outputDirectory: string, namedPreset: string) {
  const config = join(root, "config");
  const destination = join(outputDirectory, "config");
  const source = configPath(config, namedPreset);
  mkdirSync(destination, { recursive: true });
  for (const name of STAGED_FILES) {
    const bytes = readFileSync(join(config, name));
    if (name === "idhazh.json") {
      const app = z.record(z.string(), z.unknown()).parse(JSON.parse(bytes.toString("utf8")));
      writeFileSync(join(destination, name), JSON.stringify({ ...app, models_file: namedPreset }));
    } else if (name === "host-probes.json") {
      const settings = z.object({ task_profile: z.record(z.string(), z.unknown()) }).loose().parse(JSON.parse(bytes.toString("utf8")));
      writeFileSync(join(destination, name), JSON.stringify({
        ...settings, task_profile: { ...settings.task_profile, enabled: true, memory_enabled: false, machine_memory_enabled: true },
      }));
    } else {
      writeFileSync(join(destination, name), bytes);
    }
  }
  const target = join(destination, namedPreset);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, readFileSync(source));
}
