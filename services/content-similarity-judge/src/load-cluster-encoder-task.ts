/** Load the native encoder task only when an admitted draw needs its runtime. */
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import type { RecipeIdentity } from "./declare-cluster-draw";

export type ClusterEncoderBinding = {
  encoder: RecipeIdentity["encoder"]; origin: string; lease: string;
};
type ClusterEncoderTask = (
  options: { root: string; preset: string; command: string[]; signal?: AbortSignal },
  execute: (binding: ClusterEncoderBinding, directory: string, signal: AbortSignal) => Promise<number>,
) => Promise<number>;
const NativeTask = z.object({
  runTextEncoderTask: z.custom<ClusterEncoderTask>(value => typeof value === "function"),
});

export async function loadClusterEncoderTask(root: string) {
  const entry = pathToFileURL(join(root, "services", "text-encoder", "src", "run-text-encoder-task.ts")).href;
  return NativeTask.parse(await import(entry)).runTextEncoderTask;
}
