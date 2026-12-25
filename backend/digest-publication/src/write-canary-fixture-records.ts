/** Which named search and console records can be derived from a built fixture? */
import { mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DigestDateSchema, DigestDaySchema, DigestTimestampSchema } from "@idhazh/common-contracts/schemas/digest-day";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { z } from "zod";
import { writeAtomically } from "../../../packages/ledger-file-writer/src/atomic-file";

export function fixtureDayPath(digestRoot: string, date: string, file: "digest.json" | "run.json") {
  return join(digestRoot, ...DigestDateSchema.parse(date).split("-"), file);
}

export async function writeFixtureFile(path: string, data: string | Uint8Array) {
  await mkdir(dirname(path), { recursive: true });
  await writeAtomically(path, typeof data === "string" ? Buffer.from(data) : data);
}

export async function fixtureSearchModel(configRoot: string) {
  const { SearchModelConfigSchema } = await import("@idhazh/text-encoder/search-contracts");
  const raw: unknown = JSON.parse(await readFile(join(configRoot, "idhazh.json"), "utf8"));
  return SearchModelConfigSchema.parse(raw).classification_encoding;
}

export async function writeCanaryFixtureRecords(
  digestRoot: string, stateRoot: string, configRoot: string, request: unknown,
) {
  const { date, dates } = z.strictObject({
    date: DigestDateSchema, dates: z.array(DigestDateSchema),
  }).parse(request);
  if (new Set(dates).size !== dates.length || !dates.includes(date)) throw new Error("Invalid fixture day list");
  const paths = (stamp: string) => fixtureDayPath(digestRoot, stamp, "digest.json");
  const [days, manifest, encoder] = await Promise.all([
    Promise.all(dates.map(async stamp => DigestDaySchema.parse(JSON.parse(await readFile(paths(stamp), "utf8"))))),
    Bun.file(fixtureDayPath(digestRoot, date, "run.json")).json(),
    fixtureSearchModel(configRoot),
  ]);
  const day = days.find(candidate => candidate.date === date);
  if (!day || days.some((held, index) => held.date !== dates[index])) throw new Error("Fixture day does not match its named file");
  const { prepareDayMetrics } = await import("./prepare-day-metrics");
  const metrics = await prepareDayMetrics({ stateRoot, configRoot, date, day, manifest });
  for (const warning of metrics.warnings) writeEventLine(warning);
  if (metrics.write !== null) {
    await writeFixtureFile(join(stateRoot, ...metrics.write.path.split("/").slice(1)), metrics.write.bytes);
  }
  const { buildMonthSearchIndex, serializeMonthSearchIndex } = await import("./build-month-search-index");
  const indexRoot = join(dirname(digestRoot), "assist", "index");
  const months = [...new Set(dates.map(stamp => stamp.slice(0, 7)))].sort();
  let entryCount = 0;
  for (const month of months) {
    const searchDays = days.filter(held => held.date.startsWith(`${month}-`)).map(held => ({
      date: held.date,
      embeddings: held.embeddings,
      items: held.items.map(({ item_id, title, vertical }) => ({ item_id, title, vertical: vertical ?? null })),
    }));
    const { index, vectors } = buildMonthSearchIndex(
      month, searchDays, encoder,
    );
    await writeFixtureFile(join(indexRoot, `${month}.json`), serializeMonthSearchIndex(index));
    await writeFixtureFile(join(indexRoot, `${month}.bin`), vectors);
    entryCount += index.entries.length;
  }
  if (metrics.write === null) throw new Error(`No day metrics were written for ${date}`);
  return { months: months.length, entries: entryCount, day_metrics: metrics.write.path };
}

const consoleFacts = z.strictObject({
  today: DigestDateSchema, generatedAt: DigestTimestampSchema,
  feedRawDays: z.array(DigestDateSchema),
  windowDays: z.int().positive(),
  successFloorPct: z.number().min(0).max(100),
  quarantineAfter: z.int().positive(),
  reliabilityFloor: z.number().min(0).max(1),
  minimumDecisions: z.int().positive(),
  sources: z.array(z.strictObject({
    retired: z.boolean(), reliability_articles: z.int().nonnegative(), reliability: z.number().min(0).max(1),
    publications: z.int().nonnegative(), source_failures: z.int().nonnegative(),
  })),
});

export async function writeCanaryFixtureBand(
  digestRoot: string, stateRoot: string, configRoot: string, request: unknown,
) {
  const { today, generatedAt, feedRawDays, sources, ...settings } = consoleFacts.parse(request);
  const config = z.object({
    feed_history_required_days: z.int().positive(),
    decline_rate_floor: z.number().min(0).max(1),
    decline_rate_ceiling: z.number().min(0).max(1),
  }).parse(await Bun.file(join(configRoot, "digest-publisher-console.json")).json());
  const { prepareConsoleBand } = await import("./prepare-console-band");
  const { json, warnings } = await prepareConsoleBand({
    digestRoot, stateRoot, configRoot, today, generatedAt, feedRawDays, sources,
    settings: {
      ...settings,
      declineRateFloor: config.decline_rate_floor, declineRateCeiling: config.decline_rate_ceiling,
    },
    requiredFeedDays: config.feed_history_required_days,
    compaction: { compactionLagDays: 0, rowsUncompacted: 0, coversThrough: null },
  });
  for (const warning of warnings) writeEventLine(warning);
  const path = join(dirname(digestRoot), "console", "band.json");
  const held = Bun.file(path);
  if (await held.exists() && await held.text() === json) return 0;
  await writeFixtureFile(path, json);
  return 1;
}
