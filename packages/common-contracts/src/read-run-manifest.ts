/** How do historical manifest counts read against their own saved edition? */
import type { z } from "zod";
import { DigestDaySchema } from "./schemas/digest-day.schema";
import type { DigestDay } from "./schemas/digest-day.schema";
import {
  RunManifestSchema, RUN_VERTICAL_RECOUNT_VERSION, RUN_VERTICAL_COUNT_OVERFLOW,
} from "./schemas/digest-run-manifest.schema";

function isRunVerticalOverflow(error: z.ZodError): boolean {
  return error.issues.length > 0 && error.issues.every(issue =>
    issue.code === "custom" && issue.message === RUN_VERTICAL_COUNT_OVERFLOW
    && issue.path.length === 4 && issue.path[0] === "runs" && issue.path[2] === "verticals",
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function needsLegacyRecount(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && typeof value.version === "string" && value.version < RUN_VERTICAL_RECOUNT_VERSION;
}

export function readRunManifest(value: unknown, day?: DigestDay | null) {
  const parsed = RunManifestSchema.safeParse(value);
  if (day == null || !needsLegacyRecount(value)) {
    if (parsed.success) return parsed.data;
    throw parsed.error;
  }
  if (!parsed.success && !isRunVerticalOverflow(parsed.error)) throw parsed.error;
  if (!Array.isArray(value.runs) || value.date !== day.date) {
    throw new Error("Run count migration needs the same named digest day");
  }
  const counts = new Map<number, Map<string, number>>();
  for (const item of day.items) {
    if (item.vertical == null) continue;
    const run = counts.get(item.introduced_by_run) ?? new Map<string, number>();
    run.set(item.vertical, (run.get(item.vertical) ?? 0) + 1);
    counts.set(item.introduced_by_run, run);
  }
  const runs = value.runs.map(run => {
    if (!isRecord(run) || typeof run.n !== "number" || !Array.isArray(run.verticals)) return run;
    const counted = counts.get(run.n);
    return {
      ...run,
      verticals: run.verticals.map(vertical =>
        isRecord(vertical) && typeof vertical.id === "string"
          ? { ...vertical, published: counted?.get(vertical.id) ?? 0 }
          : vertical,
      ),
    };
  });
  return RunManifestSchema.parse({ ...value, version: RUN_VERTICAL_RECOUNT_VERSION, runs });
}

export async function readHistoricalRunManifest(value: unknown, readDay: () => Promise<unknown>) {
  const parsed = RunManifestSchema.safeParse(value);
  if (parsed.success) return parsed.data;
  if (!needsLegacyRecount(value) || !isRunVerticalOverflow(parsed.error)) throw parsed.error;
  const rawDay = await readDay();
  return readRunManifest(value, rawDay === null ? null : DigestDaySchema.parse(rawDay));
}
