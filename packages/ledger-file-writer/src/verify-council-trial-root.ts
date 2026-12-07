/** A paused Council writer may file only inside its own attempt's downloadable state root. */
import { lstat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { SlugSchema } from "@idhazh/common-contracts";
import type { WriterIdentity } from "@idhazh/common-contracts";

export async function verifyCouncilTrialRoot(
  trial: { checkout: string; judge_id: string }, outputRoot: string, writer: WriterIdentity | null,
) {
  if (writer?.job !== "save_council_results" || writer.shard !== 0
    || writer.pipeline_name !== null || writer.task_name !== null) {
    throw new Error("Council trial requires its settlement writer");
  }
  const parts = [
    "backend", "var", "council", "trials", writer.run_id, String(writer.attempt), SlugSchema.parse(trial.judge_id), "state",
  ];
  let parent = resolve(trial.checkout);
  if (resolve(parent, ...parts) !== outputRoot || !(await lstat(parent)).isDirectory()) {
    throw new Error("Council trial is outside its exact invocation state root");
  }
  for (const segment of parts) {
    parent = join(parent, segment);
    const found = await lstat(parent, { throwIfNoEntry: false });
    if (found !== undefined && !found.isDirectory()) throw new Error("Council trial state has an unsafe parent");
  }
}
