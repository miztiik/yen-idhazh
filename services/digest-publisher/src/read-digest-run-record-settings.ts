/** Which committed configuration belongs to the run that produced this digest? */
import { createHash } from "node:crypto";
import { z } from "zod";
import { SlugSchema } from "@idhazh/common-contracts";
import { resolveJudgeDeclarationPath } from "@idhazh/common-contracts/resolve-judge-declaration-path";
import { LlamaModelsFileSchema } from "@idhazh/common-contracts/schemas/llama-serving";
import type { AdmittedDigestInput } from "../../../backend/digest-publication/src/admit-digest-input";
import type { DigestRunRecordSettings } from "../../../backend/digest-publication/src/build-digest-run-record";
import { checkNamedCount, PublisherBaseGit } from "./publisher-base-git";
import type { PublisherBaseControl, PublisherBaseLimits } from "./publisher-base-git";
import { resolveDigestRunRecordModel } from "./resolve-digest-run-record-model";

const APP_PATH = "config/idhazh.json";
const COUNCIL_PATH = "config/llm_council.json";
const DIGEST_CONFIG_PATHS = [
  APP_PATH, COUNCIL_PATH, "config/ledgers.json", "config/sources.json", "config/taxonomy.json", "config/watchlist.json",
] as const;
const AppSettings = z.object({
  models_file: LlamaModelsFileSchema,
  observability: z.object({
    evaluation_enabled: z.boolean().default(true),
    sample_rate: z.number().gt(0).max(1).default(1),
  }).prefault({}),
});
const CouncilSettings = z.object({
  judge_names: z.array(SlugSchema), declaration_paths: z.record(SlugSchema, z.string()).optional(),
});

export async function readDigestRunRecordSettings(input: {
  repository: string;
  admission: AdmittedDigestInput;
  control: PublisherBaseControl;
  limits: PublisherBaseLimits;
}): Promise<DigestRunRecordSettings> {
  const git = await PublisherBaseGit.fromVerifiedSourceRevision(
    input.repository, input.admission.source.revision, input.control, input.limits,
  );
  const decode = (bytes: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const readNamed = async (paths: readonly string[]) => {
    const entries = await git.entries(paths);
    const named = paths.map(path => {
      const entry = entries.get(path);
      if (entry == null) throw new Error(`Source revision ${git.commit} has no ${path}`);
      return [path, entry] as const;
    });
    const blobs = await git.readMany(named.map(([, entry]) => entry));
    return new Map(named.map(([path, entry]) => [path, blobs.get(entry.oid)!]));
  };
  const files = await readNamed(DIGEST_CONFIG_PATHS);
  const app = AppSettings.parse(JSON.parse(decode(files.get(APP_PATH)!)));
  const council = CouncilSettings.parse(JSON.parse(decode(files.get(COUNCIL_PATH)!)));
  const modelPath = `config/${app.models_file}`;
  const additionalPaths = [
    modelPath, ...council.judge_names.map(name => `config/${resolveJudgeDeclarationPath(council, name)}`),
  ];
  checkNamedCount([...DIGEST_CONFIG_PATHS, ...additionalPaths], input.limits);
  for (const [path, bytes] of await readNamed(additionalPaths)) files.set(path, bytes);
  if ([...files.values()].reduce((total, bytes) => total + bytes.length, 0) > input.limits.maxTotalBytes) {
    throw new Error("Source run configuration exceeds the total byte limit");
  }
  const modelConfigJson = decode(files.get(modelPath)!);
  const digests = new Map([...files.keys()].sort().map(path =>
    [path, createHash("sha256").update(files.get(path)!).digest("hex")] as const));
  return {
    revision: git.commit,
    model: resolveDigestRunRecordModel({
      modelsFile: app.models_file, modelConfigJson, presetSha256: digests.get(modelPath)!,
      inputs: input.admission.workers.inputs,
    }),
    modelConfigJson,
    configDigests: [...digests].map(([path, sha256]) => ({ path, sha256 })),
    evaluationEnabled: app.observability.evaluation_enabled,
    evaluationSampleRate: app.observability.sample_rate,
  };
}
