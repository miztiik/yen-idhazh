/** Which source view does a test copy of the site show, folded from planted evidence by the publisher's own code? */
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { DateStampSchema } from "@idhazh/common-contracts";
import { serializeRecordsJson } from "@idhazh/common-contracts/records-json";
import { buildSourceHealthView } from "./build-source-health-view";
import type { CensusItem, SourceEvidence } from "./build-source-health-view";
import { readSourceHealthSettings } from "./read-source-health-settings";

// Far under the configured record, so the page draws counts rather than a rate.
const DAYS = 3;

type Source = Readonly<{
  id: string; title: string; offered: number; published: number; lost: number;
  seen: Partial<SourceEvidence> | null;
}>;

/** One source for each state the Voices page tells apart. `lost` failures are the source's own, the rest ours. */
function fixtureSources(retiredAt: string): readonly Source[] {
  const none = { offered: 0, published: 0, lost: 0 };
  return [
    { id: "canary-empty", title: "Canary Empty Wire", offered: 4, published: 2, lost: 2,
      seen: { strikes: 1, article_pass_rate: 0.75, article_captures: 8 } },
    { id: "canary-flaky", title: "Canary Flaky Press", offered: 3, published: 0, lost: 3,
      seen: { strikes: 2, article_pass_rate: 0.2, article_captures: 10 } },
    { id: "canary-gone", title: "Canary Gone Gazette", offered: 2, published: 1, lost: 1,
      seen: { strikes: 1, article_pass_rate: 0.9, article_captures: 10 } },
    { id: "canary-polite", title: "Canary Polite Journal", ...none, seen: null },
    { id: "canary-quiet", title: "Canary Quiet Bulletin", ...none, seen: { lifecycle: "resting", strikes: 5 } },
    { id: "canary-retired", title: "Canary Retired Register", ...none,
      seen: { lifecycle: "retired", retired_at: retiredAt } },
    { id: "canary-steady", title: "Canary Steady Times", offered: 6, published: 5, lost: 0,
      seen: { article_pass_rate: 1, article_captures: 12 } },
    { id: "canary-unruled", title: "Canary Unruled Herald", ...none, seen: { lifecycle: "unknown", strikes: null } },
  ];
}

function daysBefore(date: string, count: number): string {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - count);
  return day.toISOString().slice(0, 10);
}

function censusItems(source: Source, date: string): CensusItem[] {
  return Array.from({ length: source.offered }, (_, index): CensusItem => ({
    date, source_id: source.id, url_key: `${source.id}/${date}/${index}`,
    outcome: index < source.published ? "ok" : "failed",
    code: index < source.published ? null : index < source.published + source.lost ? "no_text" : "model_unreachable",
  }));
}

export async function writeFixtureSourceHealth(
  input: Readonly<{ configRoot: string; outputRoot: string; date: string }>,
): Promise<number> {
  const { date } = input;
  const { settings } = await readSourceHealthSettings(input.configRoot);
  const days = Array.from({ length: DAYS }, (_, index) => daysBefore(date, DAYS - index));
  const sources = fixtureSources(`${daysBefore(date, 1)}T06:00:00Z`);
  const evidence = new Map(sources.flatMap(source => source.seen === null ? [] : [[source.id, {
    observed: true, lifecycle: "eligible", strikes: 0, retired_at: null,
    availability_updated_at: `${daysBefore(date, 1)}T06:00:00Z`, article_pass_rate: null, article_captures: null,
    ...source.seen,
  } satisfies SourceEvidence] as const]));
  const view = buildSourceHealthView({
    feeds: sources, evidence, items: days.flatMap(day => sources.flatMap(source => censusItems(source, day))),
    refusals: [], settings, today: date, run_id: `${date}-1`, generated_at: `${date}T06:20:00Z`,
  });
  await mkdir(input.outputRoot, { recursive: true });
  await writeFile(join(input.outputRoot, "source-health.json"), serializeRecordsJson(view, new Set(["sources"])));
  return view.sources.length;
}

if (import.meta.main) {
  const { values } = parseArgs({ args: Bun.argv.slice(2), options: { out: { type: "string" }, date: { type: "string" } } });
  const given = z.strictObject({ out: z.string().min(1), date: DateStampSchema }).parse(values);
  const sources = await writeFixtureSourceHealth({
    configRoot: resolve("config"), outputRoot: resolve(given.out), date: given.date,
  });
  process.stdout.write(`${JSON.stringify({ sources })}\n`);
}
