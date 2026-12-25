/** How does one request reach a BERTopic worker script, and its closed reply come back? */
import { join } from "node:path";
import { z } from "zod";
import { TrackTopicsError } from "./capture-topic-failure";

const EmbedSchema = z.strictObject({ embed: z.array(z.string()).min(1) });
const ErrorSchema = z.strictObject({ error: z.string() });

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

export async function runTopicWorker<T>(input: {
  root: string;
  script: string;
  logFile: string;
  request: unknown;
  result: z.ZodType<T>;
  /** Answers the worker's requests for vectors, when the script asks for any. */
  embed?: (texts: string[]) => Promise<number[][]>;
  signal: AbortSignal;
  python?: string;
}): Promise<T> {
  const child = Bun.spawn([input.python ?? (process.platform === "win32" ? "python" : "python3"), join(input.root, input.script)], {
    cwd: input.root, stdin: "pipe", stdout: "pipe", stderr: Bun.file(input.logFile),
  });
  const kill = () => child.kill();
  input.signal.addEventListener("abort", kill, { once: true });
  const send = async (message: unknown) => {
    child.stdin.write(`${JSON.stringify(message)}\n`);
    await child.stdin.flush();
  };
  const Message = z.union([EmbedSchema, z.strictObject({ result: input.result }), ErrorSchema]);
  try {
    await send(input.request);
    for await (const line of readLines(child.stdout)) {
      const message = Message.parse(JSON.parse(line)) as z.infer<typeof EmbedSchema> | z.infer<typeof ErrorSchema> | { result: T };
      if ("embed" in message) {
        if (input.embed === undefined) throw new TrackTopicsError("TOPIC_WORKER_PROTOCOL", "Unexpected embed request");
        await send({ vectors: await input.embed(message.embed) });
        continue;
      }
      if ("error" in message) {
        throw new TrackTopicsError(`TOPIC_WORKER_FAILED_${message.error}`.slice(0, 64), `The topic worker failed; see ${input.logFile}`);
      }
      child.stdin.end();
      if (await child.exited !== 0) throw new TrackTopicsError("TOPIC_WORKER_EXITED", `The topic worker failed; see ${input.logFile}`);
      return message.result;
    }
    input.signal.throwIfAborted();
    throw new TrackTopicsError("TOPIC_WORKER_EXITED", `The topic worker ended without a result; see ${input.logFile}`);
  } finally {
    input.signal.removeEventListener("abort", kill);
    if (child.exitCode === null) child.kill();
  }
}
