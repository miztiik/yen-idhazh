/** Which named search and console records can be derived from a built fixture? */
import { mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createRootContext } from "@idhazh/common-contracts";
import { DigestDateSchema, DigestDaySchema, DigestTimestampSchema } from "@idhazh/common-contracts/schemas/digest-day";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { z } from "zod";
import { writeAtomically } from "../../../packages/ledger-file-writer/src/atomic-file";
import { DigestItemIdSchema } from "../../../packages/common-contracts/src/schemas/primitives";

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

/** Search vectors for a fixture day, encoded by the search encoder this run owns. */
export async function encodeCanarySearch(configRoot: string, request: unknown) {
  const { date, items, titles } = z.strictObject({
    date: DigestDateSchema,
    items: z.array(z.strictObject({ item_id: DigestItemIdSchema, title: z.string(), summary: z.string() })),
    titles: z.boolean(),
  }).parse(request);
  const { SEARCH_BINDING_VARIABLE, SearchBindingSchema } = await import("@idhazh/text-encoder/search-contracts");
  // The binding holds the lease, so a refusal never repeats what it read.
  let held: unknown = null;
  try {
    held = JSON.parse(process.env[SEARCH_BINDING_VARIABLE] ?? "null");
  } catch { /* refused below */ }
  const binding = SearchBindingSchema.safeParse(held);
  if (!binding.success) {
    throw new Error("the run has no owned search encoder; run it under services/text-encoder/src/run-search-encoder-task.ts");
  }
  const root = dirname(configRoot);
  const input = { root, date, items, retained: null, operation: createRootContext(), signal: new AbortController().signal };
  const { encodeDigestSearchWithBinding, prepareDigestSearch } = await import("./encode-digest-search-vectors");
  const encoded = await encodeDigestSearchWithBinding(input, binding.data);
  if (encoded.status !== "encoded" || encoded.embeddings === null) {
    throw new Error("the canary day needs search vectors and the encoder gave none");
  }
  const titleVectors: Record<string, number[]> = {};
  if (titles) {
    const { assist } = await prepareDigestSearch(input);
    const { readableShare } = await import("./choose-searchable-text");
    const readable = items.filter(item => item.title !== "" && readableShare(item.title) >= assist.min_readable_letter_share);
    const { requestSearchVectors } = await import("@idhazh/text-encoder/search-vectors");
    const vectors = await requestSearchVectors({
      root, binding: binding.data, texts: readable.map(item => item.title), maxTokens: assist.max_tokens,
      operation: input.operation, signal: input.signal,
    });
    readable.forEach((item, index) => { titleVectors[item.item_id] = vectors[index]!; });
  }
  return { embeddings: encoded.embeddings, title_vectors: titleVectors };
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
