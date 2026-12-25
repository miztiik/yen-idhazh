/** How does the BERTopic worker fit topics over precomputed vectors, asking for word vectors as it goes? */
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { TrackTopicsError } from "./capture-topic-failure";
import { SweepRowSchema } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";

export const WORKER_PATH = "services/track-topics/worker/fit_topics.py";

const WorkerResultSchema = z.strictObject({
  topics: z.array(z.int().min(-1)),
  probabilities: z.array(z.number().min(0).max(1)),
  keywords: z.record(z.string(), z.array(z.tuple([z.string(), z.number()]))),
  relative_validity: z.number().finite().nullable(),
  sweep: z.array(SweepRowSchema),
});
export type TopicFit = z.infer<typeof WorkerResultSchema>;

const WorkerMessageSchema = z.union([
  z.strictObject({ embed: z.array(z.string()).min(1) }),
  z.strictObject({ result: WorkerResultSchema }),
  z.strictObject({ error: z.string() }),
]);

async function* readLines(stream: ReadableStream<Uint8Array>) {
  const decoder = new TextDecoder();
  let pending = "";
  for await (const chunk of stream as unknown as AsyncIterable<Uint8Array>) {
    pending += decoder.decode(chunk, { stream: true });
    let end = pending.indexOf("\n");
    while (end >= 0) {
      yield pending.slice(0, end);
      pending = pending.slice(end + 1);
      end = pending.indexOf("\n");
    }
  }
}

export async function fitStoryTopics(input: {
  root: string;
  directory: string;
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

  const signal = AbortSignal.any([input.signal, AbortSignal.timeout(input.settings.limits.worker_timeout_ms)]);
  const logFile = join(directory, "worker.log");
  const child = Bun.spawn([input.python ?? (process.platform === "win32" ? "python" : "python3"), join(input.root, WORKER_PATH)], {
    cwd: input.root, stdin: "pipe", stdout: "pipe", stderr: Bun.file(logFile),
  });
  const kill = () => child.kill();
  signal.addEventListener("abort", kill, { once: true });
  const send = async (message: unknown) => {
    child.stdin.write(`${JSON.stringify(message)}\n`);
    await child.stdin.flush();
  };
  try {
    await send({
      documents_file: documentsFile, vectors_file: vectorsFile, dimensions,
      model_dir: join(directory, "model"), topics: input.settings.topics,
    });
    for await (const line of readLines(child.stdout)) {
      const message = WorkerMessageSchema.parse(JSON.parse(line));
      if ("embed" in message) {
        await send({ vectors: await input.embed(message.embed) });
        continue;
      }
      if ("error" in message) {
        throw new TrackTopicsError(`TOPIC_WORKER_FAILED_${message.error}`.slice(0, 64), `The topic worker failed; see ${logFile}`);
      }
      child.stdin.end();
      if (await child.exited !== 0) throw new TrackTopicsError("TOPIC_WORKER_EXITED", `The topic worker failed; see ${logFile}`);
      const fit = message.result;
      if (fit.topics.length !== input.documents.length || fit.probabilities.length !== input.documents.length) {
        throw new Error("Topic worker did not assign every document");
      }
      return fit;
    }
    signal.throwIfAborted();
    throw new TrackTopicsError("TOPIC_WORKER_EXITED", `The topic worker ended without a result; see ${logFile}`);
  } finally {
    signal.removeEventListener("abort", kill);
    if (child.exitCode === null) child.kill();
  }
}
