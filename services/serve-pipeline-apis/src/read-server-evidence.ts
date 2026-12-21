/** Read only the named current-task outcomes, never discover a growing log directory. */
import { join } from "node:path";
import type { z } from "zod";
import { ApiGroupSchema, serverEvidenceFilename } from "./server-evidence";
import type { ApiGroup, ServerEvidence } from "./server-evidence";

export function parseServerEvidence<Profile>(
  value: unknown, schema: z.ZodType<ServerEvidence<Profile>>, group: ApiGroup,
  expected?: { run_id: string; attempt: number },
): ServerEvidence<Profile> {
  const evidence = schema.parse(value);
  if (evidence.group !== group || (expected !== undefined
    && (evidence.run_id !== expected.run_id || evidence.attempt !== expected.attempt))) {
    throw new Error("Server evidence does not belong to this task and invocation");
  }
  return evidence;
}

export async function readServerEvidence<Profile>(
  directory: string, schema: z.ZodType<ServerEvidence<Profile>>, expected?: { run_id: string; attempt: number },
): Promise<ServerEvidence<Profile>[]> {
  const results: ServerEvidence<Profile>[] = [];
  for (const group of ApiGroupSchema.options) {
    const file = Bun.file(join(directory, serverEvidenceFilename(group)));
    if (!await file.exists()) continue;
    results.push(parseServerEvidence(await file.json(), schema, group, expected));
  }
  return results;
}
