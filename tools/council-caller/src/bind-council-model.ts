/** Bind the selected judge's committed preset bytes and permitted native overrides. */
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { CommitShaSchema, SelectedModelSchema, Sha256Schema } from "@idhazh/common-contracts";
import type { CouncilSelectedJudge } from "@idhazh/common-contracts";
import { GuardrailsModelFileSchema } from "@idhazh/model-guardrails/model-runtime";
import { measureBytes, readCouncilFile } from "@idhazh/serve-pipeline-apis/council-files";
import { councilText } from "./council-invocation";
import type { CouncilRoster } from "./read-council-roster";

const ModelSourceSchema = SelectedModelSchema.pick({ models_file: true, server_overrides: true });
const Flag = z.string().regex(/^--?[A-Za-z0-9][A-Za-z0-9-]*$/);
const Asset = z.object({
  repo: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/),
  revision: CommitShaSchema,
  file: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/),
  sha256: Sha256Schema,
  byte_count: z.int().positive().nullish(),
});
const Companion = Asset.extend({ flag: Flag.nullish() });
const PinnedPresetSchema = GuardrailsModelFileSchema.extend({
  summarizer: GuardrailsModelFileSchema.shape.summarizer.extend({
    ...Asset.shape,
    file: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*\.gguf$/),
    status: z.enum(["active", "retired"]).default("active"),
    companion_files: z.array(Companion).default([]),
    server: z.record(Flag, z.union([z.string(), z.number(), z.boolean(), z.null()])),
  }),
});
export type CouncilModelAsset = z.infer<typeof Asset>;
export type CouncilModelPreset = z.infer<typeof PinnedPresetSchema>["summarizer"];
const Declaration = /^(-{1,2}[A-Za-z0-9][A-Za-z0-9-]*(?:,\s*-{1,2}[A-Za-z0-9][A-Za-z0-9-]*)*)/;
const OverrideMinimum = new Map([["--ctx-size", 1], ["-cram", -1]]);
// Recorded alias evidence, not the build selected for execution.
export const RECORDED_COUNCIL_SERVER_HELP = "backend/idhazh/llm/b12359-llama-server-help.txt";
// These flags can move the listener, bypass its verified weights, or change the model identity.
const OwnedFlags = new Set([
  "--host", "--port", "-m", "--model", "-a", "--alias", "-mu", "--model-url",
  "-hf", "-hfr", "--hf-repo", "-hff", "--hf-file", "-hft", "--hf-token",
  "--models-dir", "--models-preset", "--context-shift", "--no-context-shift",
]);

async function overlayOverrides(
  root: string, server: CouncilModelPreset["server"], overrides: Record<string, number>,
) {
  const help = councilText(await readCouncilFile(root, RECORDED_COUNCIL_SERVER_HELP));
  const groups = help.split(/\r?\n/).flatMap(line => {
    const match = Declaration.exec(line);
    return match?.[1] === undefined ? [] : [match[1].split(",").map(flag => flag.trim())];
  });
  const allowed = new Set<string>();
  const replaced = new Set<string>();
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
    if (supplied.length > 0) group.forEach(flag => replaced.add(flag));
  }
  if (Object.keys(overrides).some(flag => !allowed.has(flag))) {
    throw new Error("Council server override is not a context or cache RAM control");
  }
  return { ...Object.fromEntries(Object.entries(server).filter(([flag]) => !replaced.has(flag))), ...overrides };
}

async function describeBoundModel(root: string, configRoot: string, declared: ReturnType<CouncilRoster["declaration"]>) {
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
  if (summarizer.status === "retired") throw new Error("Council preset is retired");
  if (summarizer.sha256 !== summarizer.declared_for) throw new Error("Council preset does not declare its pinned weights");
  const files = [summarizer.file, ...summarizer.companion_files.map(asset => asset.file)].sort();
  if (files.some((file, index) => files.slice(index + 1).some(other => other === file || other.startsWith(`${file}/`)))) {
    throw new Error("Council model files conflict in the weights cache");
  }
  const flags = [...Object.keys(summarizer.server), ...summarizer.companion_files.flatMap(asset => asset.flag ?? [])];
  if (flags.some(flag => OwnedFlags.has(flag))) throw new Error("Council preset overrides an owned native launch field");
  const server = await overlayOverrides(root, summarizer.server, server_overrides);
  const selected = SelectedModelSchema.parse({
    models_file, server_overrides, preset_sha256: measureBytes(bytes).sha256,
    model_id: summarizer.id, weights_sha256: summarizer.sha256,
  });
  return { selected, preset: { ...summarizer, server } };
}

export async function bindCouncilModel(root: string, configRoot: string, declared: ReturnType<CouncilRoster["declaration"]>) {
  return (await describeBoundModel(root, configRoot, declared))?.selected ?? null;
}

export async function verifyCouncilModel(root: string, configRoot: string, roster: CouncilRoster, judge: CouncilSelectedJudge) {
  if (judge.model !== null && "model_observation" in judge.model) {
    throw new Error("An observed Council selection requires the TypeScript serving task");
  }
  const bound = await describeBoundModel(root, configRoot, roster.declaration(judge.tenant));
  if (!isDeepStrictEqual(bound?.selected ?? null, judge.model)) {
    throw new Error("Selected model differs from its committed preset or server overrides");
  }
  return bound?.preset ?? null;
}
