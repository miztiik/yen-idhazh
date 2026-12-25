/** How does the BERTopic worker fit topics over precomputed vectors, asking for word vectors as it goes? */
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { SweepRowSchema } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import { runTopicWorker } from "./run-topic-worker";

export const WORKER_PATH = "services/track-topics/worker/fit_topics.py";

const score = z.number().finite().nullable();
const WorkerResultSchema = z.strictObject({
  topics: z.array(z.int().min(-1)),
  probabilities: z.array(z.number().min(0).max(1)),
  keywords: z.record(z.string(), z.array(z.tuple([z.string(), z.number()]))),
  representatives: z.record(z.string(), z.array(z.int().nonnegative())),
  scores: z.strictObject({ silhouette: score, dbcv: score, coherence_cv: score }),
  sweep: z.array(SweepRowSchema),
});
export type TopicFit = z.infer<typeof WorkerResultSchema>;

export async function fitStoryTopics(input: {
  root: string;
  directory: string;
  /** Where the fitted model is saved. */
  modelDirectory: string;
  documents: readonly string[];
  vectors: readonly (readonly number[])[];
  settings: TrackTopicsSettings;
  embed: (texts: string[]) => Promise<number[][]>;
  signal: AbortSignal;
  python?: string;
}): Promise<TopicFit> {
  if (input.documents.length !== input.vectors.length) throw new Error("Every topic document needs one vector");
  const dimensions = input.vectors[0]?.length ?? 0;
  const directory = join(input.directory, `fit-${randomUUID()}`);
  await mkdir(directory, { recursive: true });
  const documentsFile = join(directory, "documents.json");
  const vectorsFile = join(directory, "vectors.f32");
  await writeFile(documentsFile, JSON.stringify(input.documents));
  const flat = new Float32Array(input.vectors.length * dimensions);
  input.vectors.forEach((vector, row) => flat.set(vector, row * dimensions));
  await writeFile(vectorsFile, new Uint8Array(flat.buffer));

  const fit = await runTopicWorker({
    root: input.root,
    script: WORKER_PATH,
    logFile: join(directory, "worker.log"),
    request: {
      documents_file: documentsFile, vectors_file: vectorsFile, dimensions,
      model_dir: input.modelDirectory, topics: input.settings.topics,
    },
    result: WorkerResultSchema,
    embed: input.embed,
    signal: AbortSignal.any([input.signal, AbortSignal.timeout(input.settings.limits.worker_timeout_ms)]),
    ...(input.python === undefined ? {} : { python: input.python }),
  });
  if (fit.topics.length !== input.documents.length || fit.probabilities.length !== input.documents.length) {
    throw new Error("Topic worker did not assign every document");
  }
  return fit;
}
