/** Record closed Council program and unit events without exception or input text. */
import { appendFile } from "node:fs/promises";
import { councilDestination } from "@idhazh/serve-pipeline-apis/council-files";

export const councilExit = {
  0: { label: "ok", sentence: "every unit finished and the rows landed" },
  1: { label: "failed", sentence: "a unit failed, or the rows did not land (stale or lost)" },
  2: { label: "refused", sentence: "stopped before any unit ran" },
  3: { label: "push_refused", sentence: "main refused every push, so nothing landed" },
} as const;
export type CouncilLocalExit = keyof typeof councilExit;
export const utcStamp = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
export const errorName = (error: unknown) => error instanceof Error && /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(error.constructor.name)
  ? error.constructor.name : "CouncilWorkFailed";

export function councilEvents(root: string, path: string | undefined) {
  return async ({ event, ...fields }: { event: string; [key: string]: unknown }, level: "info" | "error" = "info") => {
    const line = JSON.stringify({ event, at: new Date().toISOString(), level, ...fields }) + "\n";
    if (path !== undefined) await appendFile(await councilDestination(root, path, true), line, "utf8");
    process.stderr.write(line);
  };
}
export type CouncilEvents = ReturnType<typeof councilEvents>;
