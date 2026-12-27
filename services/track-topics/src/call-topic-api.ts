/** How does a job post one request to its own track-topics listener and read the answer by its contract? */
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import type { z } from "zod";

export async function callTopicApi<T>(
  origin: string, path: string, body: unknown, schema: z.ZodType<T>, maxResponseBytes: number, signal: AbortSignal,
): Promise<T> {
  const response = await fetch(new URL(path, origin), {
    method: "POST", redirect: "error", proxy: "", timeout: false, signal,
    headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  } as RequestInit & { timeout: false });
  if (response.status !== 200) {
    await response.body?.cancel();
    throw new Error(`${path} refused with status ${response.status}`);
  }
  return schema.parse(await readOwnedResponse(response, maxResponseBytes));
}
