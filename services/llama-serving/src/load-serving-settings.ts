/** Read the serving controls and one named model preset from an operator-owned config root. */
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { join } from "node:path";
import {
  LLAMA_SERVING_CONTRACT_VERSION, LlamaModelPresetSchema, LlamaModelsFileSchema,
} from "@idhazh/common-contracts/schemas/llama-serving";
import { CommitShaSchema, Sha256Schema } from "@idhazh/common-contracts";
import { z } from "zod";
import { parseNativeModelOrigin } from "./read-native-model";

// Config must be bounded before any of its settings can be read.
const CONFIG_FILE_MAX_BYTES = 1_048_576;
const MAX_TIMER_MS = 2_147_483_647;
const SERVING_SETTINGS_VERSION = "2026-12-22";
const PositiveInt = z.int().positive();
const TimerMs = PositiveInt.max(MAX_TIMER_MS);
const TransferSeconds = PositiveInt.max(Math.floor(MAX_TIMER_MS / 1_000));
const HttpsBase = z.string().max(2048).regex(/^https:\/\/[^/?#@\s\\]+(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*\/?$/u)
  .refine(value => URL.canParse(value), "Expected a credential-free HTTPS base URL");
const HttpsOrigin = HttpsBase.refine(value => URL.parse(value)?.pathname === "/", "Expected an HTTPS origin");

export const ServingSettingsSchema = z.strictObject({
  version: z.literal(SERVING_SETTINGS_VERSION),
  max_request_bytes: PositiveInt,
  max_response_bytes: PositiveInt,
  body_read_timeout_ms: TimerMs,
  entry_proof_output_tokens: PositiveInt,
  max_native_metadata_bytes: PositiveInt,
  assets: z.strictObject({
    model_hub_origin: HttpsOrigin,
    runtime_release_base_url: HttpsBase,
    metadata_timeout_ms: TimerMs,
    metadata_max_header_bytes: PositiveInt,
    download_connect_seconds: TransferSeconds,
    download_timeout_seconds: TransferSeconds,
    download_retries: z.int().nonnegative(),
    download_min_bytes_per_second: PositiveInt,
    download_max_redirects: z.int().nonnegative(),
    archive_max_bytes: PositiveInt,
    archive_max_unpacked_bytes: PositiveInt,
    archive_max_members: PositiveInt,
    archive_max_listing_bytes: PositiveInt,
    tool_timeout_ms: TimerMs,
  }).refine(
    assets => assets.download_connect_seconds <= assets.download_timeout_seconds,
    "The connection timeout cannot exceed the transfer timeout",
  ),
}).meta({
  version: SERVING_SETTINGS_VERSION,
  readCompatibility: "Live serving settings are read from the operator-owned config root.",
  changelog: [{ version: SERVING_SETTINGS_VERSION, change: "Declare the HTTP, metadata, transfer and extraction limits." }],
});

export type ServingSettings = z.infer<typeof ServingSettingsSchema>;
type AssetSource = { repo: string; file: string };
const AppPointer = z.object({
  models_file: LlamaModelsFileSchema,
  model_server: z.object({ base_url: z.string() }),
});

const Entry = LlamaModelPresetSchema.shape.summarizer;
const LegacyPins = { revision: CommitShaSchema, sha256: Sha256Schema, byte_count: PositiveInt.nullish() };
const LegacyCompanion = Entry.shape.companion_files.unwrap().element.safeExtend(LegacyPins);
const LegacyPreset = z.strictObject({
  version: z.literal("2026-12-21"),
  summarizer: Entry.safeExtend({
    ...LegacyPins, declared_for: Sha256Schema, companion_files: z.array(LegacyCompanion).default([]),
  }),
});

async function readConfigFile(configRoot: string, name: string) {
  const parts = name.split("/");
  const leaf = parts.pop()!;
  let directory = await realpath(configRoot);
  for (const part of parts) {
    directory = join(directory, part);
    if (!(await lstat(directory)).isDirectory()) throw new Error(`Unsafe configuration directory for ${name}`);
  }
  const path = join(directory, leaf);
  const before = await lstat(path);
  if (!before.isFile() || before.size > CONFIG_FILE_MAX_BYTES) {
    throw new Error(`Configuration ${name} is not a bounded regular file`);
  }
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const opened = await file.stat();
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size) {
      throw new Error(`Configuration ${name} changed while opening`);
    }
    const bytes = Buffer.alloc(opened.size + 1);
    let size = 0;
    while (size < bytes.length) {
      const { bytesRead } = await file.read(bytes, size, bytes.length - size, size);
      if (bytesRead === 0) break;
      size += bytesRead;
    }
    const after = await file.stat();
    if (size !== opened.size || after.mtimeMs !== opened.mtimeMs || after.ctimeMs !== opened.ctimeMs) {
      throw new Error(`Configuration ${name} changed while reading`);
    }
    const contents = bytes.subarray(0, size);
    try {
      const json: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(contents));
      return { json, contents };
    } catch { throw new Error(`Invalid JSON in ${name}`); }
  } finally { await file.close(); }
}

export async function loadServingSettings(configRoot: string): Promise<ServingSettings> {
  const { json } = await readConfigFile(configRoot, "llama-serving.json");
  return ServingSettingsSchema.parse(json);
}

function readModelPreset(raw: unknown) {
  if (typeof raw !== "object" || raw === null || !("version" in raw) || raw.version !== LegacyPreset.shape.version.value) {
    return LlamaModelPresetSchema.parse(raw).summarizer;
  }
  // The old readers still require these fields. None participates in live source selection.
  const { revision, sha256, byte_count, declared_for, companion_files, ...entry } = LegacyPreset.parse(raw).summarizer;
  return LlamaModelPresetSchema.parse({
    version: LLAMA_SERVING_CONTRACT_VERSION,
    summarizer: { ...entry, companion_files: companion_files.map(({ repo, file, flag }) => ({ repo, file, flag })) },
  }).summarizer;
}

export async function readServingPreset({ configRoot, modelsFile }: { configRoot: string; modelsFile?: string }) {
  const [settings, app] = await Promise.all([
    loadServingSettings(configRoot), readConfigFile(configRoot, "idhazh.json"),
  ]);
  if (typeof app.json === "object" && app.json !== null && Object.hasOwn(app.json, "models")) {
    throw new Error("idhazh.json must select a named preset through models_file, not models");
  }
  const pointer = AppPointer.parse(app.json);
  const models_file = LlamaModelsFileSchema.parse(modelsFile ?? pointer.models_file);
  const { json, contents } = await readConfigFile(configRoot, models_file);
  const entry = readModelPreset(json);
  if (entry.status === "retired") throw new Error("Selected model preset is retired");
  const native = parseNativeModelOrigin(pointer.model_server.base_url);
  if (native === undefined) throw new Error("model_server.base_url must name an explicit loopback HTTP port");
  const request_timeout_ms = TimerMs.parse(Math.ceil(entry.request_timeout_minutes * 60_000));
  const files: readonly [AssetSource, ...AssetSource[]] = [
    { repo: entry.repo, file: entry.file }, ...entry.companion_files.map(({ repo, file }) => ({ repo, file })),
  ];
  return {
    models_file, preset_sha256: createHash("sha256").update(contents).digest("hex"),
    entry, files, native, request_timeout_ms, settings,
  };
}

export type ServingPreset = Awaited<ReturnType<typeof readServingPreset>>;
