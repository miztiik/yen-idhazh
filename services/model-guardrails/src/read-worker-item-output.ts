/** What did the worker leave for one planted page: its saved summary, its health row, the model's reply, or nothing? */
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  WORKER_HEALTH_SUFFIX, WORKER_SUMMARY_CAPTURE_SUFFIX, WORKER_SUMMARY_SUFFIX, WorkerHealthReadSchema,
  WorkerSummaryCaptureReadSchema, WorkerSummaryReadSchema,
} from "@idhazh/common-contracts";
import type { WorkerHealthRead, WorkerSummaryCaptureRead, WorkerSummaryRead } from "@idhazh/common-contracts";
import type { z } from "zod";

// A summary, health row or captured call is a few kilobytes; a file past this bound is not one a worker wrote.
const MAX_WORKER_FILE_BYTES = 262_144;

export type WorkerItemOutput =
  | { kind: "absent" }
  | { kind: "unreadable" }
  | {
    kind: "found"; summary: WorkerSummaryRead | null; health: WorkerHealthRead | null;
    capture: WorkerSummaryCaptureRead | null;
  };

async function readJsonFile<Shape extends z.ZodType>(path: string, schema: Shape): Promise<z.output<Shape> | null | "unreadable"> {
  try {
    if ((await stat(path)).size > MAX_WORKER_FILE_BYTES) return "unreadable";
    const parsed = schema.safeParse(JSON.parse(await readFile(path, "utf8")));
    return parsed.success ? parsed.data : "unreadable";
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    if (error instanceof SyntaxError) return "unreadable";
    throw error;
  }
}

export async function readWorkerItemOutput(
  itemsRoot: string, capturesRoot: string, itemId: string,
): Promise<WorkerItemOutput> {
  const summary = await readJsonFile(join(itemsRoot, `${itemId}${WORKER_SUMMARY_SUFFIX}`), WorkerSummaryReadSchema);
  const health = await readJsonFile(join(itemsRoot, `${itemId}${WORKER_HEALTH_SUFFIX}`), WorkerHealthReadSchema);
  if (summary === "unreadable" || health === "unreadable") return { kind: "unreadable" };
  if (summary === null && health === null) return { kind: "absent" };
  const capture = await readJsonFile(
    join(capturesRoot, `${itemId}${WORKER_SUMMARY_CAPTURE_SUFFIX}`), WorkerSummaryCaptureReadSchema,
  );
  return { kind: "found", summary, health, capture: capture === "unreadable" ? null : capture };
}
