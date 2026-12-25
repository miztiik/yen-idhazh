import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { readServingPreset } from "@idhazh/llama-serving/settings";
import { stageCandidateConfig } from "../../llama-serving/src/stage-candidate-config";
import { stageDigestTrialConfig } from "../scripts/stage-digest-trial-config";
import { spellDigestSampling } from "../src/build-digest-pipeline-inputs";
import { createDigestModelExchange } from "../src/digest-model-exchange";
import { recordedDigestServing } from "./recorded-digest-serving";

test("a trial changes only its admitted preset controls without moving the model recipient", async () => {
  const source = resolve(import.meta.dir, "..", "..", "..", "config");
  const app = await Bun.file(join(source, "idhazh.json")).json();
  const root = join(import.meta.dir, "..", `.digest-trial-${randomUUID()}`);
  const config = join(root, "config");
  try {
    for (const name of ["idhazh.json", "llama-serving.json", "taxonomy.json", app.models_file,
      app.prompt_files.write_digest_summary, app.prompt_files.classify_digest_editorial,
      app.prompt_files.plan_visual, app.prompt_files.request_summary_length]) {
      const path = join(config, name);
      await mkdir(dirname(path), { recursive: true });
      await copyFile(join(source, name), path);
    }
    const committedTrials = await Bun.file(join(source, "pipeline-tests.json")).json();
    await writeFile(join(config, "pipeline-tests.json"), JSON.stringify({
      ...committedTrials, test_cases: [{ id: "narrow", enabled: true, n_ctx: 1024, asks_for_a_visual_plan: false }],
    }));
    await stageCandidateConfig(root, app.models_file, "pipeline-tests");
    const { binding } = await recordedDigestServing(root);
    const result = await stageDigestTrialConfig(root, "narrow", binding.model_observation);
    const casePreset = await readServingPreset({ configRoot: result.configRoot, authorityRoot: config });
    expect(result.observation.files).toEqual(binding.model_observation.files);
    expect(result.observation.preset_sha256).not.toBe(binding.model_observation.preset_sha256);
    expect(casePreset.entry.server[Object.hasOwn(casePreset.entry.server, "-c") ? "-c" : "--ctx-size"]).toBe(1024);
    const modified = await readFile(join(result.configRoot, app.models_file), "utf8");
    expect(spellDigestSampling(modified)).toEqual(spellDigestSampling(await readFile(join(source, app.models_file), "utf8")));
    expect(await Bun.file(join(result.configRoot, "idhazh.json")).json())
      .toMatchObject({ visuals: { enabled_kinds: [] }, model_server: app.model_server });
    expect(await Bun.file(join(result.configRoot, "taxonomy.json")).exists()).toBe(false);
    const observed = await recordedDigestServing(root, undefined, {
      configRoot: result.configRoot, observation: result.observation,
    });
    const exchange = await createDigestModelExchange(root, observed, result.configRoot);
    expect(exchange.summaryLengthTemplate).toBe(await Bun.file(join(config, app.prompt_files.request_summary_length)).text());

    const candidatePath = join(root, "backend", "var", "candidate-config", "idhazh.json");
    const candidate = await Bun.file(candidatePath).json();
    await writeFile(candidatePath, JSON.stringify({
      ...candidate, model_server: { ...candidate.model_server, base_url: "http://127.0.0.1:18881" },
    }));
    await expect(stageDigestTrialConfig(root, "narrow", binding.model_observation))
      .rejects.toThrow("cannot change the committed model server address");
  } finally { await rm(root, { force: true, recursive: true }); }
});
