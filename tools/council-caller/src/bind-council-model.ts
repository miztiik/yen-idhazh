/** Bind the selected judge's committed preset bytes and permitted native overrides. */
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { CommitShaSchema, SelectedModelSchema } from "@idhazh/common-contracts";
import type { CouncilSelectedJudge } from "@idhazh/common-contracts";
import { GuardrailsModelFileSchema } from "@idhazh/model-guardrails/model-runtime";
import { measureBytes, readCouncilFile } from "@idhazh/serve-pipeline-apis/council-files";
import { councilText, readCouncilJson } from "./council-invocation";
import type { CouncilRoster } from "./read-council-roster";

const ModelSourceSchema = SelectedModelSchema.pick({ models_file: true, server_overrides: true });
const PinnedPresetSchema = GuardrailsModelFileSchema.extend({
  summarizer: GuardrailsModelFileSchema.shape.summarizer.extend({ revision: CommitShaSchema }),
});
const NativeBuild = z.object({ build: z.string().regex(/^b\d+$/) });
const Declaration = /^(-{1,2}[A-Za-z0-9][A-Za-z0-9-]*(?:,\s*-{1,2}[A-Za-z0-9][A-Za-z0-9-]*)*)/;
const OverrideMinimum = new Map([["--ctx-size", 1], ["-cram", -1]]);

async function validateOverrides(root: string, configRoot: string, server: Record<string, unknown>, overrides: Record<string, number>) {
  const { build } = NativeBuild.parse(await readCouncilJson(configRoot, "llama-cpp-pin.json"));
  const help = councilText(await readCouncilFile(root, `backend/idhazh/llm/${build}-llama-server-help.txt`));
  const groups = help.split(/\r?\n/).flatMap(line => {
    const match = Declaration.exec(line);
    return match?.[1] === undefined ? [] : [match[1].split(",").map(flag => flag.trim())];
  });
  const allowed = new Set<string>();
  for (const [key, minimum] of OverrideMinimum) {
    const aliases = groups.filter(group => group.includes(key));
    const group = aliases[0];
    if (aliases.length !== 1 || group === undefined
      || group.some(flag => groups.filter(item => item.includes(flag)).length !== 1)) {
      throw new Error("Council native flag declaration is missing or ambiguous");
    }
    const presetFlags = group.filter(flag => Object.hasOwn(server, flag));
    const supplied = group.filter(flag => Object.hasOwn(overrides, flag));
    if (presetFlags.length > 1 || supplied.length > 1 || (key === "--ctx-size" && presetFlags.length !== 1)
      || supplied.some(flag => overrides[flag]! < minimum)) {
      throw new Error("Council preset or judge-local native override is refused");
    }
    group.forEach(flag => allowed.add(flag));
  }
  if (Object.keys(overrides).some(flag => !allowed.has(flag))) {
    throw new Error("Council server override is not a context or cache RAM control");
  }
}

export async function bindCouncilModel(root: string, configRoot: string, declared: ReturnType<CouncilRoster["declaration"]>) {
  const { raw, runs_model } = declared;
  if (!runs_model) {
    if (Object.hasOwn(raw, "models_file") || Object.hasOwn(raw, "server_overrides")) {
      throw new Error("A model-free Council judge cannot select a preset or override");
    }
    return null;
  }
  const { models_file, server_overrides } = ModelSourceSchema.parse({
    models_file: raw.models_file, server_overrides: raw.server_overrides,
  });
  const bytes = await readCouncilFile(configRoot, models_file);
  const { summarizer } = PinnedPresetSchema.parse(JSON.parse(councilText(bytes)));
  if (summarizer.sha256 !== summarizer.declared_for) throw new Error("Council preset does not declare its pinned weights");
  await validateOverrides(root, configRoot, summarizer.server, server_overrides);
  return SelectedModelSchema.parse({
    models_file, server_overrides, preset_sha256: measureBytes(bytes).sha256,
    model_id: summarizer.id, weights_sha256: summarizer.sha256,
  });
}

export async function verifyCouncilModel(root: string, configRoot: string, roster: CouncilRoster, judge: CouncilSelectedJudge) {
  if (!isDeepStrictEqual(await bindCouncilModel(root, configRoot, roster.declaration(judge.tenant)), judge.model)) {
    throw new Error("Selected model differs from its committed preset or server overrides");
  }
}
