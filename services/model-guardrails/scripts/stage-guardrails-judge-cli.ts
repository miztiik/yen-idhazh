/** Name the standalone judge preset, then apply its validated overrides to the candidate copy. */
import { join, resolve } from "node:path";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import { applyJudgeServerOverrides } from "@idhazh/llama-serving/judge-server-overrides";
import { readServingConfigFile, readServingPreset } from "@idhazh/llama-serving/settings";
import { z } from "zod";
import { readGuardrailsJudgeConfig } from "../src/judge-canaries";

const PresetDocument = z.looseObject({ summarizer: z.looseObject({}) });

async function main(root: string, operation: string | undefined) {
  const authorityRoot = join(root, "config");
  const { models_file: modelsFile, server_overrides: overrides } = await readGuardrailsJudgeConfig(authorityRoot);
  if (operation === "describe") {
    const preset = await readServingPreset({ configRoot: authorityRoot, modelsFile });
    process.stdout.write(`models_file=${preset.models_file}\n`);
    return;
  }
  if (operation !== "apply") throw new Error("Expected describe or apply");
  const configRoot = join(root, "backend", "var", "candidate-config");
  const preset = await readServingPreset({ configRoot, authorityRoot });
  if (preset.models_file !== modelsFile) throw new Error("The scratch candidate is not the declared guardrails judge");
  const server = applyJudgeServerOverrides(preset.entry, overrides);
  const raw = PresetDocument.parse((await readServingConfigFile(configRoot, modelsFile)).json);
  const file = join(configRoot, modelsFile);
  await writeAtomically(file, Buffer.from(`${JSON.stringify({ ...raw, summarizer: { ...raw.summarizer, server } }, null, 2)}\n`));
}

if (import.meta.main) await main(resolve("."), process.argv[2]);
