/** Which committed settings and staged model may this task select? */
import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { EncoderIdentitySchema, EncoderPresetSchema, EncoderSettingsSchema, PresetFileSchema } from "./declare-encoder-contracts";
import {
  VerifierIdentitySchema,
  VerifierPresetFileSchema,
  VerifierPresetSchema,
  type VerifierIdentity,
  type VerifierPreset,
} from "./declare-verifier-contracts";
import { isMissingPath } from "./verify-encoder-assets";

export function readEncoderOptions(args: string[], task: boolean) {
  const { values, positionals, tokens } = parseArgs({
    args, allowPositionals: task, strict: true, tokens: true,
    options: {
      root: { type: "string" }, settings: { type: "string" }, preset: { type: "string" },
      assets: { type: "string" }, help: { type: "boolean" },
      "recording-context": { type: "string" },
    },
  });
  const seen = new Set<string>();
  let separator = false;
  for (const token of tokens) {
    if (token.kind === "option-terminator") separator = true;
    if (token.kind === "positional" && !separator) throw new Error("Trusted command must follow --");
    if (token.kind === "option") {
      if (seen.has(token.name) || token.value === "") throw new Error("Duplicate or empty encoder option");
      seen.add(token.name);
    }
  }
  if (!task && values["recording-context"] !== undefined) throw new Error("Preparation cannot record a task");
  if (task && !values.help && positionals.length === 0) throw new Error("A trusted encoder task command is required");
  return { ...values, command: positionals };
}

export function checkoutPath(root: string, path: string) {
  const result = relative(root, resolve(root, path));
  if (!result || isAbsolute(result) || result.split(sep).some(part => part === "..")) {
    throw new Error("Encoder paths must remain inside the checkout");
  }
  return result.replaceAll("\\", "/");
}

async function readConfigFile(root: string, path: string, directory: string) {
  const name = checkoutPath(root, await realpath(resolve(root, path)));
  if (!name.startsWith(`${directory}/`) || !name.endsWith(".json")) throw new Error("Invalid encoder config location");
  return { name, raw: await readFile(join(root, name)) };
}

export async function loadEncoderConfig(options: {
  root?: string;
  settings?: string;
  preset?: string;
  assets?: string;
  requireVerifier?: boolean;
}) {
  const root = await realpath(resolve(options.root ?? process.cwd()));
  const settingsFile = await readConfigFile(root, options.settings ?? "config/text-encoder/settings.json", "config/text-encoder");
  const settings = EncoderSettingsSchema.parse(JSON.parse(settingsFile.raw.toString("utf8")));
  const presetFile = await readConfigFile(root, options.preset ?? settings.default_preset_file, "config/text-encoder/presets");
  const presetPath = PresetFileSchema.parse(presetFile.name);
  const preset = EncoderPresetSchema.parse(JSON.parse(presetFile.raw.toString("utf8")));
  if (preset.max_tokens > settings.max_work_tokens) throw new Error("One full text must fit the work budget");
  const identity = EncoderIdentitySchema.parse({
    model_id: preset.model_id, revision: preset.revision, runtime: preset.runtime,
    dimensions: preset.dimensions, max_tokens: preset.max_tokens,
    preset_sha256: createHash("sha256").update(presetFile.raw).digest("hex"),
  });
  const assetPath = checkoutPath(root, options.assets ?? `backend/var/text-encoder/${identity.preset_sha256}`);
  if (!assetPath.startsWith("backend/var/")) throw new Error("Stage encoder assets under backend/var");
  let verifier: {
    presetPath: string;
    preset: VerifierPreset;
    identity: VerifierIdentity;
    assetPath: string;
    assets: string;
  } | null = null;
  if (settings.verifier_preset_file !== null) {
    let verifierFile: Awaited<ReturnType<typeof readConfigFile>> | null = null;
    try {
      verifierFile = await readConfigFile(root, settings.verifier_preset_file, "config/text-encoder/presets");
    } catch (error) {
      if (options.requireVerifier || !isMissingPath(error)) throw error;
    }
    if (verifierFile !== null) {
      const verifierPresetPath = VerifierPresetFileSchema.parse(verifierFile.name);
      const verifierPreset = VerifierPresetSchema.parse(JSON.parse(verifierFile.raw.toString("utf8")));
      if (verifierPreset.max_tokens * 2 > settings.max_verify_work_tokens) {
        throw new Error("One bidirectional verification pair must fit the verifier work budget");
      }
      const verifierIdentity = VerifierIdentitySchema.parse({
        model_id: verifierPreset.model_id,
        revision: verifierPreset.revision,
        runtime: verifierPreset.runtime,
        head_kind: verifierPreset.head_kind,
        max_tokens: verifierPreset.max_tokens,
        preset_sha256: createHash("sha256").update(verifierFile.raw).digest("hex"),
      });
      const verifierAssetPath = checkoutPath(root, `backend/var/text-encoder/${verifierIdentity.preset_sha256}`);
      if (!verifierAssetPath.startsWith("backend/var/")) throw new Error("Stage verifier assets under backend/var");
      verifier = {
        presetPath: verifierPresetPath,
        preset: verifierPreset,
        identity: verifierIdentity,
        assetPath: verifierAssetPath,
        assets: join(root, verifierAssetPath),
      };
    }
  }
  return {
    root, settings, settingsPath: settingsFile.name, preset, presetPath, identity,
    assetPath, assets: join(root, assetPath), verifier,
  };
}
