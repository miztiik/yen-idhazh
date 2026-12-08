/** Read the Council config values consumed as Actions job outputs. */
import { join } from "node:path";
import { z } from "zod";
import { readCouncilFile } from "@idhazh/serve-pipeline-apis/council-files";
import { councilText } from "./council-invocation";
import { readCouncilRuntimePin } from "./read-council-runtime-pin";
import { measureCouncilBounds } from "./run-council-machine-task";
import { errorName } from "./write-council-events";

const ACTIONS_JOB_LIMIT_MINUTES = 6 * 60;
const JobBounds = z.object({
  planning_timeout_minutes: z.int().positive().max(ACTIONS_JOB_LIMIT_MINUTES),
  collection_timeout_minutes: z.int().positive(),
});
const ShardBound = z.object({ shard_timeout_minutes: z.int().positive() });
const Input = z.enum(["bounds", "shard-bound", "runtime-pin"]);

async function readBounds(configRoot: string, path: string, names: readonly string[]): Promise<unknown> {
  const text = councilText(await readCouncilFile(configRoot, path));
  // Number conversion would otherwise make JSON 1.0 and 1e0 indistinguishable from 1.
  return JSON.parse(text, (key: string, value: unknown, context?: { source?: string }) =>
    names.includes(key) && !/^[1-9]\d*$/.test(context?.source ?? "") ? null : value);
}

async function readPlanningBounds(configRoot: string) {
  return JobBounds.parse(await readBounds(configRoot, "llm_council_job_timeouts.json", Object.keys(JobBounds.shape)));
}
export async function readCouncilPlanningTimeout(configRoot: string) {
  return (await readPlanningBounds(configRoot)).planning_timeout_minutes;
}

export async function readCouncilJobInputs(input: {
  root: string; env: NodeJS.ProcessEnv; signal: AbortSignal; command: z.infer<typeof Input>;
}) {
  const configRoot = join(input.root, "config");
  switch (input.command) {
    case "bounds":
      return measureCouncilBounds({ ...input, execute: () => readPlanningBounds(configRoot) });
    case "shard-bound":
      return ShardBound.parse(await readBounds(configRoot, "llm_council.json", Object.keys(ShardBound.shape)));
    case "runtime-pin":
      return { llama_cpp_build: (await readCouncilRuntimePin(configRoot)).build };
  }
}

if (import.meta.main) {
  const cancellation = new AbortController();
  const stop = () => cancellation.abort(new Error("Council input read cancelled"));
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    const [command] = z.tuple([Input]).parse(Bun.argv.slice(2));
    const outputs = await readCouncilJobInputs({
      root: process.cwd(), env: process.env, command, signal: cancellation.signal,
    });
    cancellation.signal.throwIfAborted();
    process.stdout.write(Object.entries(outputs).map(([key, value]) => `${key}=${value}\n`).join(""));
  } catch (error) {
    const fields = error instanceof z.ZodError ? error.issues.map(issue => issue.path.join(".")).filter(Boolean) : [];
    process.stderr.write(`${JSON.stringify({ event: "council_job_inputs_failed", error: errorName(error), fields })}\n`);
    process.exitCode = 1;
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}
