/** Stage only the model pointer and selected preset for a scratch candidate. */
import { randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { SlugSchema } from "@idhazh/common-contracts";
import { LlamaModelPresetSchema, LlamaModelsFileSchema } from "@idhazh/common-contracts/schemas/llama-serving";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { z } from "zod";
import { readServingConfigFile, ServingAppPointerSchema } from "./load-serving-settings";

const CandidatePointer = ServingAppPointerSchema.loose().extend({
  model_server: ServingAppPointerSchema.shape.model_server.loose(),
  run: z.looseObject({ trial_state_dirname: SlugSchema.nullish() }),
});

async function writeCandidateFile(path: string, bytes: Uint8Array | string) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  await writeFile(temporary, bytes, { flag: "wx" });
  try { await rename(temporary, path); }
  finally { await rm(temporary, { force: true }); }
}

export async function stageCandidateConfig(root: string, want: string | undefined, trialState: string | undefined) {
  const configRoot = join(root, "config");
  const source = await readServingConfigFile(configRoot, "idhazh.json");
  const pointer = CandidatePointer.parse(source.json);
  const models_file = LlamaModelsFileSchema.parse(want?.trim() || pointer.models_file);
  const { json, contents } = await readServingConfigFile(configRoot, models_file);
  if (LlamaModelPresetSchema.parse(json).summarizer.status === "retired") throw new Error("The selected candidate preset is retired");
  const run = trialState ? { ...pointer.run, trial_state_dirname: SlugSchema.parse(trialState) } : pointer.run;
  const output = join(root, "backend", "var", "candidate-config");
  const selected = join(output, models_file);
  await mkdir(dirname(selected), { recursive: true });
  await writeCandidateFile(selected, contents);
  await writeCandidateFile(join(output, "idhazh.json"), `${JSON.stringify({ ...pointer, models_file, run }, null, 2)}\n`);
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: { "models-file": { type: "string" }, "trial-state": { type: "string" } },
  });
  try { await stageCandidateConfig(process.cwd(), values["models-file"], values["trial-state"]); }
  catch (error) {
    writeLogLine(error instanceof z.ZodError
      ? "Candidate preset, trial state or pointer failed validation"
      : "Could not read the selected candidate or write its scratch configuration");
    process.exitCode = 1;
  }
}
