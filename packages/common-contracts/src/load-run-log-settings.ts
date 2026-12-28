/** What may the console leave out of an event that the run log keeps whole? */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { writeLogLine } from "./write-log-line";

export const RUN_LOG_SETTINGS_VERSION = "2026-12-25";
export const RunLogSettingsSchema = z.strictObject({
  version: z.literal(RUN_LOG_SETTINGS_VERSION),
  console: z.enum(["short", "whole"]),
  // A field of the event's envelope by name, or one of its data as `data.<name>`.
  short_omits: z.array(z.string().regex(/^(data\.)?[a-z_]+$/)),
}).meta({
  version: RUN_LOG_SETTINGS_VERSION,
  readCompatibility: "current_only; read from the checkout that runs",
  changelog: [{ version: RUN_LOG_SETTINGS_VERSION, change: "Name what the console's short line leaves out." }],
});
export type RunLogSettings = z.infer<typeof RunLogSettingsSchema>;

const loaded = new Map<string, RunLogSettings | undefined>();

/** The committed settings under `root`, or undefined where a checkout declares none that can be used. */
export function loadRunLogSettings(root: string): RunLogSettings | undefined {
  if (!loaded.has(root)) {
    try {
      loaded.set(root, RunLogSettingsSchema.parse(JSON.parse(readFileSync(join(root, "config", "run-log.json"), "utf8"))));
    } catch (error) {
      // Logging never stops a job, so a broken file is reported once and lines stay whole.
      loaded.set(root, undefined);
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) {
        writeLogLine("::warning title=Run log::config/run-log.json cannot be used, so console lines stay whole");
      }
    }
  }
  return loaded.get(root);
}
