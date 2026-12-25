/** How do the model's topic names get written back into the saved BERTopic model? */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { Topic } from "./declare-topic-contracts";
import { runTopicWorker } from "./run-topic-worker";

export const MOUNT_WORKER_PATH = "services/track-topics/worker/mount_labels.py";

export async function mountTopicLabels(input: {
  root: string;
  modelDirectory: string;
  topics: readonly Pick<Topic, "topic_id" | "label">[];
  timeoutMs: number;
  signal: AbortSignal;
}): Promise<boolean> {
  // Only a run that fitted the model holds it; a run that carried topics has nothing to name.
  if (!existsSync(join(input.modelDirectory, "config.json"))) return false;
  await runTopicWorker({
    root: input.root,
    script: MOUNT_WORKER_PATH,
    logFile: join(input.modelDirectory, "..", "mount-labels.log"),
    request: {
      model_dir: input.modelDirectory,
      labels: Object.fromEntries(input.topics.map(topic => [String(topic.topic_id), topic.label])),
    },
    result: z.strictObject({ labelled: z.int().nonnegative() }),
    signal: AbortSignal.any([input.signal, AbortSignal.timeout(input.timeoutMs)]),
  });
  return true;
}
