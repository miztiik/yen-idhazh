/** How does one committed model declaration supply verified weights, launch flags, and staged task configuration? */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { CommitShaSchema, Sha256Schema, SlugSchema } from "@idhazh/common-contracts";
import { z } from "zod";
import { ModelSelectionSchema, WorkflowError } from "./contracts/summary-eval-artifacts.schema";
import type { ModelSelection } from "./contracts/summary-eval-artifacts.schema";
import { NonblankTextSchema } from "./contracts/workflow-settings.schema";

const ModelsFileNameSchema = z.string().regex(/^models\/[a-z0-9]+(?:[.-][a-z0-9]+)*\.json$/);
const FlagSchema = z.string().regex(/^--?[A-Za-z0-9][A-Za-z0-9-]*$/);
const RepoSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/);
const CompanionPathSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/);
const GgufFileSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*\.gguf$/);

const OWNED_SERVER_FLAGS = new Set([
  "--host", "--port", "-m", "--model", "-a", "--alias", "-mu", "--model-url",
  "-hf", "-hfr", "--hf-repo", "-hff", "--hf-file", "-hft", "--hf-token",
  "--models-dir", "--models-preset", "--context-shift", "--no-context-shift",
]);

export const CompanionAssetSchema = z.object({
  repo: RepoSchema,
  revision: CommitShaSchema,
  file: CompanionPathSchema,
  sha256: Sha256Schema,
  byte_count: z.int().positive().nullish(),
  flag: FlagSchema.nullish(),
});
export type CompanionAsset = z.infer<typeof CompanionAssetSchema>;

export const SummarizerEntrySchema = z.object({
  id: SlugSchema,
  repo: RepoSchema,
  revision: CommitShaSchema,
  file: GgufFileSchema,
  sha256: Sha256Schema,
  declared_for: Sha256Schema,
  byte_count: z.int().positive().nullish(),
  quantisation: NonblankTextSchema.regex(/^[A-Za-z0-9_.-]+$/),
  status: z.enum(["active", "retired"]).default("active"),
  request_timeout_minutes: z.number().positive().finite(),
  sampling: z.record(z.string(), z.unknown()),
  server: z.record(FlagSchema, z.union([z.string(), z.number(), z.boolean(), z.null()])),
  companion_files: z.array(CompanionAssetSchema).default([]),
  chat_template_kwargs: z.record(z.string(), z.unknown()).default({}),
  thinking_close: z.string().min(1).nullable().default(null),
  reasoning_delimiters: z.tuple([z.string().min(1), z.string().min(1)]).nullable().default(null),
});
export type SummarizerEntry = z.infer<typeof SummarizerEntrySchema>;

const ModelsConfigSchema = z.object({
  summarizer: SummarizerEntrySchema,
});

const AppConfigPointerSchema = z.object({
  models_file: ModelsFileNameSchema,
  model_server: z.object({
    base_url: z.string().min(1),
  }),
});

export interface NativeGenerationOrigin {
  readonly base_url: string;
  readonly host: "127.0.0.1" | "::1";
  readonly port: number;
  readonly request_timeout_ms: number;
}

export interface DeclaredModelAsset {
  readonly repo: string;
  readonly revision: string;
  readonly file: string;
  readonly sha256: string;
  readonly byte_count: number | null;
  readonly flag: string | null;
}

export interface SelectedEvaluationModel {
  readonly identity: ModelSelection;
  readonly entry: SummarizerEntry;
  readonly native: NativeGenerationOrigin;
  readonly files: readonly DeclaredModelAsset[];
}

export function parseLoopbackOrigin(baseUrl: string, requestTimeoutMs: number): NativeGenerationOrigin {
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new Error("Invalid model_server.base_url");
  }
  const rawPort = parsed.port;
  const port = Number(rawPort);
  const host = parsed.hostname === "127.0.0.1"
    ? "127.0.0.1"
    : parsed.hostname === "[::1]"
    ? "::1"
    : null;
  if (
    parsed.protocol !== "http:"
    || host === null
    || !rawPort
    || !Number.isInteger(port)
    || port < 1
    || port > 65535
    || parsed.username !== ""
    || parsed.password !== ""
    || (parsed.pathname !== "" && parsed.pathname !== "/")
    || parsed.search !== ""
    || parsed.hash !== ""
    || !Number.isFinite(requestTimeoutMs)
    || requestTimeoutMs <= 0
  ) {
    throw new Error("model_server.base_url must name one private loopback HTTP origin");
  }
  const formattedHost = host === "::1" ? "[::1]" : host;
  return {
    base_url: `http://${formattedHost}:${port}`,
    host,
    port,
    request_timeout_ms: requestTimeoutMs,
  };
}

function resolveUnderConfig(configRoot: string, wanted: string): string {
  const validName = ModelsFileNameSchema.parse(wanted);
  const canonicalConfig = realpathSync(configRoot);
  const target = realpathSync(resolve(configRoot, validName));
  const rel = relative(canonicalConfig, target);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error("Model file escaped config/");
  }
  return target;
}

function readEvaluationPresetSource(root: string, namedModelsFile: string) {
  const configRoot = join(root, "config");
  const app = AppConfigPointerSchema.parse(JSON.parse(readFileSync(join(configRoot, "idhazh.json"), "utf8")));
  const wanted = ModelsFileNameSchema.parse(namedModelsFile.trim() || app.models_file);
  const encoded = readFileSync(resolveUnderConfig(configRoot, wanted));
  const declarationSha256 = createHash("sha256").update(encoded).digest("hex");
  return { app, wanted, encoded, declarationSha256 };
}

export function verifyEvaluationPresetSource(
  root: string, namedModelsFile: string, expected: Pick<SelectedEvaluationModel["identity"], "models_file" | "declaration_sha256">,
): void {
  try {
    const { wanted, declarationSha256 } = readEvaluationPresetSource(root, namedModelsFile);
    if (expected.models_file === wanted && expected.declaration_sha256 === declarationSha256) return;
  } catch {
    throw new WorkflowError("RECEIPT_INVALID", "input");
  }
  throw new WorkflowError("RECEIPT_INVALID", "input");
}

export function selectEvaluationModel(root: string, namedModelsFile: string): SelectedEvaluationModel {
  try {
    const { app, wanted, encoded, declarationSha256 } = readEvaluationPresetSource(root, namedModelsFile);
    const modelsRaw: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(encoded));
    const { summarizer: entry } = ModelsConfigSchema.parse(modelsRaw);
    if (entry.status === "retired") {
      throw new Error("Selected model preset is retired");
    }
    if (entry.declared_for !== entry.sha256) {
      throw new Error("Selected model settings do not match declared_for sha256");
    }
    const allFlags = [
      ...Object.keys(entry.server),
      ...entry.companion_files.flatMap(companion => companion.flag ? [companion.flag] : []),
    ];
    if (allFlags.some(flag => OWNED_SERVER_FLAGS.has(flag))) {
      throw new Error("Selected model preset overrides an owned server launch flag");
    }
    const files: DeclaredModelAsset[] = [
      {
        repo: entry.repo,
        revision: entry.revision,
        file: entry.file,
        sha256: entry.sha256,
        byte_count: entry.byte_count ?? null,
        flag: null,
      },
      ...entry.companion_files.map(companion => ({
        repo: companion.repo,
        revision: companion.revision,
        file: companion.file,
        sha256: companion.sha256,
        byte_count: companion.byte_count ?? null,
        flag: companion.flag ?? null,
      })),
    ];
    const sortedNames = files.map(item => item.file).sort();
    for (let i = 0; i < sortedNames.length; i += 1) {
      const current = sortedNames[i]!;
      for (let j = i + 1; j < sortedNames.length; j += 1) {
        const other = sortedNames[j]!;
        if (other === current || other.startsWith(`${current}/`)) {
          throw new Error("Declared model files conflict in backend/models/");
        }
      }
    }
    const native = parseLoopbackOrigin(app.model_server.base_url, entry.request_timeout_minutes * 60_000);
    const identity = ModelSelectionSchema.parse({
      models_file: wanted,
      declaration_sha256: declarationSha256,
      model_id: entry.id,
      repo: files[0]!.repo,
      revision: files[0]!.revision,
      filename: files[0]!.file,
      sha256: files[0]!.sha256,
      quantisation: entry.quantisation,
    });
    return { identity, entry, native, files };
  } catch {
    throw new WorkflowError("MODEL_INVALID", "input");
  }
}

const STAGED_CONFIG_FILES = [
  "idhazh.json",
  "hono-server.json",
  "host-fingerprints.json",
  "host-probes.json",
  "ledgers.json",
] as const;

export function stageRunConfiguration(
  root: string,
  outputDirectory: string,
  selected: SelectedEvaluationModel,
): void {
  const destination = join(outputDirectory, "config");
  mkdirSync(destination, { recursive: true });
  for (const name of STAGED_CONFIG_FILES) {
    const sourceBytes = readFileSync(join(root, "config", name));
    if (name === "idhazh.json") {
      const parsed = JSON.parse(sourceBytes.toString("utf8")) as Record<string, unknown>;
      parsed.models_file = selected.identity.models_file;
      writeFileSync(join(destination, name), JSON.stringify(parsed), "utf8");
    } else if (name === "host-probes.json") {
      const parsed = JSON.parse(sourceBytes.toString("utf8")) as {
        task_profile: Record<string, unknown>;
      };
      parsed.task_profile = {
        ...parsed.task_profile,
        enabled: true,
        memory_enabled: false,
        machine_memory_enabled: true,
      };
      writeFileSync(join(destination, name), JSON.stringify(parsed), "utf8");
    } else {
      writeFileSync(join(destination, name), sourceBytes);
    }
  }
  const stagedModelPath = join(destination, selected.identity.models_file);
  mkdirSync(dirname(stagedModelPath), { recursive: true });
  writeFileSync(stagedModelPath, readFileSync(join(root, "config", selected.identity.models_file)));
}

export function verifyStagedSelection(
  outputDirectory: string,
  selected: SelectedEvaluationModel,
): void {
  try {
    const configDir = join(outputDirectory, "config");
    const encoded = readFileSync(join(configDir, selected.identity.models_file));
    const digest = createHash("sha256").update(encoded).digest("hex");
    const stagedApp = AppConfigPointerSchema.parse(
      JSON.parse(readFileSync(join(configDir, "idhazh.json"), "utf8")),
    );
    const stagedOrigin = parseLoopbackOrigin(stagedApp.model_server.base_url, selected.native.request_timeout_ms);
    if (
      digest !== selected.identity.declaration_sha256
      || stagedApp.models_file !== selected.identity.models_file
      || stagedOrigin.base_url !== selected.native.base_url
    ) {
      throw new WorkflowError("RECEIPT_INVALID", "input");
    }
  } catch (error) {
    if (error instanceof WorkflowError) throw error;
    throw new WorkflowError("RECEIPT_INVALID", "input");
  }
}

export function buildLlamaServerArgv(
  binaryPath: string,
  weightsRelativePath: string,
  selected: SelectedEvaluationModel,
  quietFlags: readonly string[],
): [string, ...string[]] {
  const argv: [string, ...string[]] = [
    binaryPath,
    "--model",
    weightsRelativePath,
    "--alias",
    selected.entry.id,
    "--no-context-shift",
    "--port",
    String(selected.native.port),
  ];
  for (const [flag, value] of Object.entries(selected.entry.server)) {
    argv.push(flag);
    if (value !== null) {
      argv.push(typeof value === "boolean" ? (value ? "True" : "False") : String(value));
    }
  }
  for (const companion of selected.entry.companion_files) {
    if (companion.flag != null) {
      argv.push(companion.flag, `backend/models/${companion.file}`);
    }
  }
  argv.push("--host", selected.native.host, ...quietFlags);
  return argv;
}
