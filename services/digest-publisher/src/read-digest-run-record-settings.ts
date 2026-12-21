/** Which committed configuration belongs to the run that produced this digest? */
import { createHash } from "node:crypto";
import { z } from "zod";
import { SlugSchema } from "@idhazh/common-contracts";
import type { AdmittedDigestInput } from "../../../backend/digest-publication/src/admit-digest-input";
import type { DigestRunRecordSettings } from "../../../backend/digest-publication/src/build-digest-run-record";
import { EvaluationModelRefSchema } from "../../../packages/common-contracts/src/schemas/similarity-judge-evaluation.schema";
import { checkNamedCount, PublisherBaseGit } from "./publisher-base-git";
import type { PublisherBaseControl, PublisherBaseLimits } from "./publisher-base-git";

const APP_PATH = "config/idhazh.json";
const COUNCIL_PATH = "config/llm_council.json";
const DIGEST_CONFIG_PATHS = [
  APP_PATH, COUNCIL_PATH, "config/ledgers.json", "config/sources.json", "config/taxonomy.json", "config/watchlist.json",
] as const;
const AppSettings = z.object({
  models_file: z.string().regex(/^models\/[a-z0-9]+(?:[.-][a-z0-9]+)*\.json$/),
  observability: z.object({
    evaluation_enabled: z.boolean().default(true),
    sample_rate: z.number().gt(0).max(1).default(1),
  }).prefault({}),
});
const CouncilSettings = z.object({ judge_names: z.array(SlugSchema) });
const ModelSettings = z.object({
  summarizer: z.object(EvaluationModelRefSchema.shape),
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
  const additionalPaths = [modelPath, ...council.judge_names.map(name => `config/judges/${name}.json`)];
  checkNamedCount([...DIGEST_CONFIG_PATHS, ...additionalPaths], input.limits);
  for (const [path, bytes] of await readNamed(additionalPaths)) files.set(path, bytes);
  if ([...files.values()].reduce((total, bytes) => total + bytes.length, 0) > input.limits.maxTotalBytes) {
    throw new Error("Source run configuration exceeds the total byte limit");
  }
  const modelConfigJson = decode(files.get(modelPath)!);
  return {
    revision: git.commit,
    model: ModelSettings.parse(JSON.parse(modelConfigJson)).summarizer,
    modelConfigJson,
    configDigests: [...files.keys()].sort().map(path => ({
      path, sha256: createHash("sha256").update(files.get(path)!).digest("hex"),
    })),
    evaluationEnabled: app.observability.evaluation_enabled,
    evaluationSampleRate: app.observability.sample_rate,
  };
}
