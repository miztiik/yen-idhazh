/** How does the cluster service read accepted ledger state, compute rollups, and settle candidate UUID lifecycle changes? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  compactPeriods, DateStampSchema, DigestItemIdSchema,
  SchemaVersionSchema, Sha256Schema, StoryClustersRollupSchema,
} from "@idhazh/common-contracts";
import type { CompactIndex, StoryClustersRollup } from "@idhazh/common-contracts";
import {
  acceptedStoryClusterDays as readAcceptedDays,
  compactLedgerStem,
  daysAscending as buildDaysAscending,
  decodeVerifiedLedgerContainer,
  existingRegularLedgerFiles,
  loadVerifiedCompactIndexes,
  parseStoryClusterUtcDayMs,
  readAcceptedStoryClusters,
  readVerifiedRawDayContainers,
  settleStoryClustersLifecycle,
  StoryClustersLedgerError,
} from "@idhazh/ledger-file-writer";
import type { StoredVerifiedLedgerRow } from "@idhazh/ledger-file-writer";
import { z } from "zod";
import { ClusterInputError } from "./cluster-errors";
import { formatInstantMicros, instantMicros } from "./cluster-utc";
import {
  AcceptedStoryClustersObservation, SettledStoryClusterState, STORY_CLUSTERS_ROW_VERSION,
} from "./declare-cluster-contracts";
import type { Cluster, ClusterDiagnostics, ProjectedStoryItem, Skip } from "./declare-cluster-contracts";
import {
  AcceptedActiveSlice, CandidateClusterIds, compareIdentities,
} from "./declare-cluster-identity";
import type { LifecycleChange } from "./declare-cluster-identity";

export { AcceptedStoryClustersObservation as AcceptedStoryClustersRowSchema, STORY_CLUSTERS_ROW_VERSION };
export type { AcceptedStoryClustersObservation };
const PUBLISHED_MAX_VERSION = "2026-09-12T18:40";
const DAY_MS = 86_400_000;
const utf8 = new TextDecoder("utf-8", { fatal: true });

const PublishedLedgerRowSchema = z.strictObject({
  version: SchemaVersionSchema,
  url_key: Sha256Schema,
  published_on: DateStampSchema,
  item_id: DigestItemIdSchema,
});
type PublishedLedgerRow = z.infer<typeof PublishedLedgerRowSchema>;

const GardenerSettingsSchema = z.object({
  first_ledger_year: z.union([z.int().positive(), z.string().regex(/^\d{4}$/)]),
});

export type ResolvedStoryBase = {
  revision: string;
  date: string;
  cutoff: string;
  previous: AcceptedStoryClustersObservation | null;
  priorKeys: ReadonlySet<string>;
  maySettle: boolean;
  active: AcceptedActiveSlice;
};

type Period = CompactIndex["period"];
type CompactEntry = CompactIndex["entries"][number];

function fail(message: string, cause?: unknown): never {
  throw new ClusterInputError(message, cause === undefined ? undefined : { cause });
}

function wrapLedgerError<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof StoryClustersLedgerError) fail(error.message, error);
    throw error;
  }
}

async function wrapAsyncLedgerError<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof StoryClustersLedgerError) fail(error.message, error);
    throw error;
  }
}

export function daysAscending(firstDay: string, throughDay: string): string[] {
  return wrapLedgerError(() => buildDaysAscending(firstDay, throughDay));
}

export async function acceptedStoryClusterDays(throughDay: string, configDir: string): Promise<string[]> {
  return wrapAsyncLedgerError(() => readAcceptedDays(throughDay, configDir));
}

export async function readAcceptedStoryClustersRow(
  stateDir: string,
  throughDay: string,
  configDir: string,
): Promise<AcceptedStoryClustersObservation | null> {
  return wrapAsyncLedgerError(() => readAcceptedStoryClusters(stateDir, throughDay, configDir));
}

function settlePublishedDayRows(
  files: readonly (readonly StoredVerifiedLedgerRow<PublishedLedgerRow>[])[],
): PublishedLedgerRow[] {
  const bestRank = new Map<string, [number, number]>();
  for (const [position, rows] of files.entries()) {
    for (const held of rows) {
      const prev = bestRank.get(held.identity.unit_id);
      if (
        prev === undefined
        || held.identity.attempt > prev[0]
        || (held.identity.attempt === prev[0] && position > prev[1])
      ) {
        bestRank.set(held.identity.unit_id, [held.identity.attempt, position]);
      }
    }
  }
  const kept = new Map<string, PublishedLedgerRow>();
  for (const [position, rows] of files.entries()) {
    for (const held of rows) {
      const rank = bestRank.get(held.identity.unit_id)!;
      if (rank[0] !== held.identity.attempt || rank[1] !== position) continue;
      const key = `${held.row.url_key}\0${held.row.published_on}\0${held.row.item_id}`;
      if (!kept.has(key)) kept.set(key, held.row);
    }
  }
  return [...kept.values()];
}

export async function readPublishedUrlKeys(
  stateDir: string,
  throughDay: string,
  publishedWindowDays: number,
  configDir: string,
): Promise<Set<string>> {
  const endMs = wrapLedgerError(() => parseStoryClusterUtcDayMs(throughDay));
  let firstDay: string;
  if (publishedWindowDays === -1) {
    const gardener = GardenerSettingsSchema.parse(
      JSON.parse(utf8.decode(await readFile(join(configDir, "gardener", "config", "idhazh_gardener.json")))),
    );
    firstDay = `${String(gardener.first_ledger_year).padStart(4, "0")}-01-01`;
    if (firstDay > throughDay) fail("configured first ledger year is after the input day");
  } else if (publishedWindowDays >= 1) {
    firstDay = new Date(endMs - publishedWindowDays * DAY_MS).toISOString().slice(0, 10);
  } else {
    fail("Story admissions require a finite published-ledger window");
  }
  const wanted = daysAscending(firstDay, throughDay);
  const { yearly, monthly, daily } = await wrapAsyncLedgerError(
    () => loadVerifiedCompactIndexes(stateDir, "published"),
  );
  const years = new Map((yearly ? compactPeriods(yearly) : []).map(entry => [entry.covers, entry]));
  const months = new Map((monthly ? compactPeriods(monthly) : []).map(entry => [entry.covers, entry]));
  const compactDays = new Map((daily ? compactPeriods(daily) : []).map(entry => [entry.covers, entry]));

  const parsePublished = (cells: Record<string, unknown>, rowDay: string): PublishedLedgerRow => {
    const row = PublishedLedgerRowSchema.parse(cells);
    if (row.published_on !== rowDay) fail("published: row published_on disagrees with covers");
    return row;
  };

  const compactCache = new Map<string, StoredVerifiedLedgerRow<PublishedLedgerRow>[]>();
  async function readPublishedCompact(period: Period, entry: CompactEntry) {
    const cacheKey = `${period}:${entry.covers}`;
    const existing = compactCache.get(cacheKey);
    if (existing !== undefined) return existing;
    if (entry.state !== "packed") {
      compactCache.set(cacheKey, []);
      return [];
    }
    const candidates = await wrapAsyncLedgerError(
      () => existingRegularLedgerFiles(compactLedgerStem(stateDir, "published", period, entry.covers)),
    );
    if (candidates.length === 0) {
      fail("Story admissions require complete compact published evidence");
    }
    const container = await wrapAsyncLedgerError(() => decodeVerifiedLedgerContainer(
      candidates[0]!,
      "published",
      { covers: entry.covers, period, maxSchemaVersion: PUBLISHED_MAX_VERSION },
      parsePublished,
    ));
    if (
      container.bytes.byteLength !== entry.bytes
      || container.rows.length !== entry.rows
      || (entry.file_sha256 != null && container.sha256 !== entry.file_sha256)
    ) {
      fail("Story admissions require complete compact published evidence");
    }
    compactCache.set(cacheKey, container.rows);
    return container.rows;
  }

  const keys = new Set<string>();
  for (const day of wanted) {
    const yearEntry = years.get(day.slice(0, 4));
    const monthEntry = months.get(day.slice(0, 7));
    const dayEntry = compactDays.get(day);
    const match = yearEntry !== undefined ? { period: "yearly" as const, entry: yearEntry }
      : monthEntry !== undefined ? { period: "monthly" as const, entry: monthEntry }
      : dayEntry !== undefined ? { period: "daily" as const, entry: dayEntry }
      : undefined;
    if (match !== undefined) {
      if (match.entry.state === "lost" || match.entry.lost_days.includes(day)) {
        fail("Story admissions require complete compact published evidence");
      }
      const packed = (await readPublishedCompact(match.period, match.entry)).filter(held => held.day === day);
      for (const row of settlePublishedDayRows([packed])) keys.add(row.url_key);
    }
    const rawFiles = (await wrapAsyncLedgerError(() => readVerifiedRawDayContainers(
      stateDir, "published", day, PUBLISHED_MAX_VERSION, parsePublished,
    ))).map(entry => entry.rows);
    for (const row of settlePublishedDayRows(rawFiles)) keys.add(row.url_key);
  }
  return keys;
}

export async function resolveStoryBase(input: {
  stateDir: string;
  configDir: string;
  revision: string;
  day: string;
  publishedWindowDays: number;
  now: string;
  preparedCutoff: string | null;
  publish: boolean;
}): Promise<ResolvedStoryBase> {
  wrapLedgerError(() => parseStoryClusterUtcDayMs(input.day));
  const nowMicros = instantMicros(input.now);
  const nowDay = formatInstantMicros(nowMicros).slice(0, 10);
  if (input.day > nowDay) {
    fail("Assembly requires a trusted UTC clock at or after its edition date");
  }
  if (input.preparedCutoff !== null) {
    const preparedMicros = instantMicros(input.preparedCutoff);
    const preparedDay = formatInstantMicros(preparedMicros).slice(0, 10);
    if (preparedDay !== input.day || preparedMicros > nowMicros) {
      fail("Prepared story cutoff is outside its trusted edition");
    }
  }
  const requested = input.preparedCutoff !== null
    ? formatInstantMicros(instantMicros(input.preparedCutoff))
    : formatInstantMicros(nowMicros);

  if (input.publish && requested.slice(0, 10) === input.day) {
    const latest = await readAcceptedStoryClustersRow(input.stateDir, nowDay, input.configDir);
    if (latest === null || latest.active.cutoff.slice(0, 10) <= input.day) {
      const cutoff = latest !== null && instantMicros(latest.active.cutoff) > instantMicros(requested)
        ? latest.active.cutoff
        : requested;
      const priorKeys = await readPublishedUrlKeys(
        input.stateDir, input.day, input.publishedWindowDays, input.configDir,
      );
      const active = latest !== null
        ? latest.active
        : AcceptedActiveSlice.parse({ cutoff, clusters: [] });
      return {
        revision: input.revision,
        date: input.day,
        cutoff,
        previous: latest,
        priorKeys,
        maySettle: true,
        active,
      };
    }
  }

  const endOfDay = `${input.day}T23:59:59.999999Z`;
  const cutoff = instantMicros(requested) <= instantMicros(endOfDay) ? requested : endOfDay;
  return {
    revision: input.revision,
    date: input.day,
    cutoff,
    previous: null,
    priorKeys: new Set(),
    maySettle: false,
    active: AcceptedActiveSlice.parse({ cutoff, clusters: [] }),
  };
}

export function settleLifecycleChanges(
  candidate: CandidateClusterIds,
  previous: AcceptedStoryClustersObservation | null,
  day: string,
  maxLifecycleEntries: number,
): LifecycleChange[] {
  return wrapLedgerError(
    () => settleStoryClustersLifecycle(candidate, previous, day, maxLifecycleEntries),
  );
}

const BOILERPLATE_COLLAPSE_MIN_OUTLETS = 3;

export function deriveStoryClustersRollup(input: {
  clusters: readonly Cluster[];
  skips: readonly Skip[];
  todayItemIds: ReadonlySet<string>;
  diagnostics: ClusterDiagnostics;
}): StoryClustersRollup {
  const foldedClusters = input.clusters.filter(cluster => cluster.member_item_ids.length >= 2);
  const multiOutletGroups = foldedClusters.filter(cluster => cluster.total_outlets_today >= 2).length;
  const sameOutletOnlyGroups = foldedClusters.length - multiOutletGroups;
  const faithfulSum = foldedClusters.reduce((sum, cluster) => sum + cluster.faithful_outlets_today, 0);
  const totalSum = foldedClusters.reduce((sum, cluster) => sum + cluster.total_outlets_today, 0);
  const boilerplateCollapsed = foldedClusters.filter(
    cluster =>
      cluster.total_outlets_today >= BOILERPLATE_COLLAPSE_MIN_OUTLETS
      && cluster.unique_summary_count === 1,
  ).length;

  const earlierClusters = input.clusters.filter(cluster => cluster.earlier_outlets_36h > 0);
  const groupsWithEarlier = earlierClusters.length;
  const itemsLinkedEarlier = earlierClusters.reduce(
    (sum, cluster) => sum + cluster.member_item_ids.length,
    0,
  );

  let groupedMeanCosine: number | null = null;
  let worstMinCosine: number | null = null;
  let p10MinCosine: number | null = null;
  let groupedMedianWords: number | null = null;

  if (foldedClusters.length >= 1) {
    const totalGroupedMembers = foldedClusters.reduce(
      (sum, cluster) => sum + cluster.member_item_ids.length,
      0,
    );
    const weightedCosineSum = foldedClusters.reduce(
      (sum, cluster) => sum + (cluster.centroid_mean_cosine ?? -1) * cluster.member_item_ids.length,
      0,
    );
    const minCosines = foldedClusters
      .map(cluster => cluster.centroid_min_cosine ?? -1)
      .sort((left, right) => left - right);
    groupedMeanCosine = Math.max(-1, Math.min(1, weightedCosineSum / totalGroupedMembers));
    worstMinCosine = minCosines[0]!;
    const pos = 0.1 * (minCosines.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    p10MinCosine = minCosines[lo]! + (pos - lo) * (minCosines[hi]! - minCosines[lo]!);

    const words = foldedClusters
      .map(cluster => cluster.median_summary_words)
      .sort((left, right) => left - right);
    const mid = Math.floor(words.length / 2);
    groupedMedianWords = words.length % 2 === 1
      ? words[mid]!
      : (words[mid - 1]! + words[mid]!) / 2;
  }

  let skippedMissingTime = 0;
  let skippedOther = 0;
  for (const skip of input.skips) {
    if (skip.role !== "full" || !input.todayItemIds.has(skip.item_id)) continue;
    if (skip.code === "MISSING_TIME") skippedMissingTime++;
    else skippedOther++;
  }

  const { diagnostics } = input;
  return StoryClustersRollupSchema.parse({
    multi_outlet_groups_today: multiOutletGroups,
    same_outlet_only_groups_today: sameOutletOnlyGroups,
    faithful_outlet_coverage_sum: faithfulSum,
    total_outlet_coverage_sum: totalSum,
    groups_with_earlier_outlets_36h: groupsWithEarlier,
    items_linked_earlier_36h: itemsLinkedEarlier,
    grouped_centroid_mean_cosine: groupedMeanCosine,
    worst_group_centroid_min_cosine: worstMinCosine,
    p10_group_centroid_min_cosine: p10MinCosine,
    boilerplate_collapsed_groups: boilerplateCollapsed,
    grouped_median_summary_words: groupedMedianWords,
    silhouette_grouped: diagnostics.topology.silhouette_grouped,
    silhouette_all: diagnostics.topology.silhouette_all,
    davies_bouldin_index: diagnostics.topology.davies_bouldin_index,
    calinski_harabasz_index: diagnostics.topology.calinski_harabasz_index,
    dbcv_index: diagnostics.topology.dbcv_index,
    hubness_skewness_k10: diagnostics.topology.hubness_skewness_k10,
    items_skipped_missing_time: skippedMissingTime,
    items_skipped_other: skippedOther,
    merges_by_headline: diagnostics.merges_by_trigger.headline,
    merges_by_singleton_cosine: diagnostics.merges_by_trigger.singleton_cosine,
    merges_by_centroid_guard: diagnostics.merges_by_trigger.centroid_guard,
    merges_by_title_relax: diagnostics.merges_by_trigger.title_relax,
    merges_vetoed_anchor: diagnostics.merges_vetoed_by_guard.anchor,
    merges_vetoed_same_outlet: diagnostics.merges_vetoed_by_guard.same_outlet,
    merges_vetoed_diameter: diagnostics.merges_vetoed_by_guard.diameter,
    merges_verified_same_event: diagnostics.merges_verified_same_event,
    merges_rejected_different_event: diagnostics.merges_rejected_different_event,
    merges_deferred_stage2: diagnostics.merges_deferred_stage2,
    encode_elapsed_ms: diagnostics.encode_elapsed_ms,
    cluster_elapsed_ms: diagnostics.cluster_elapsed_ms,
    verify_elapsed_ms: diagnostics.verify_elapsed_ms,
    vector_cache_hits: diagnostics.vector_cache_hits,
    vector_cache_misses: diagnostics.vector_cache_misses,
  });
}

export function settleStoryClustersCandidate(input: {
  base: ResolvedStoryBase;
  candidate: CandidateClusterIds;
  recipeSha256: string;
  maxLifecycleEntries: number;
  groupingEligibleItemIds: readonly string[];
  projectedItems: readonly ProjectedStoryItem[];
  rollup?: StoryClustersRollup | null;
}): SettledStoryClusterState | null {
  if (!input.base.maySettle) return null;
  const candidate = CandidateClusterIds.parse(input.candidate);
  if (candidate.cutoff.slice(0, 10) !== input.base.date) {
    fail("cluster candidate cutoff does not fall on the edition's UTC date");
  }
  const previous = input.base.previous;
  if (
    previous !== null
    && (previous.date > input.base.date || instantMicros(candidate.cutoff) < instantMicros(previous.active.cutoff))
  ) {
    fail("cluster candidate cannot precede its accepted base");
  }
  const eligible = new Set(input.groupingEligibleItemIds);
  for (const item of input.projectedItems) {
    if (
      item.same_story_as !== null
      && (!eligible.has(item.item_id) || !eligible.has(item.same_story_as))
    ) {
      fail("folds must only link articles whose full representation completed");
    }
  }
  const sameDay = previous !== null && previous.date === input.base.date ? previous : null;
  const settledLifecycle = settleLifecycleChanges(
    candidate, previous, input.base.date, input.maxLifecycleEntries,
  );
  return SettledStoryClusterState.parse({
    accepted_base: candidate.accepted_base,
    source_delivery: candidate.source_delivery,
    recipe_sha256: input.recipeSha256,
    max_lifecycle_entries: input.maxLifecycleEntries,
    observation_revision: sameDay === null ? 1 : sameDay.observation_revision + 1,
    previous,
    candidate,
    grouping_eligible_item_ids: [...eligible].sort(compareIdentities),
    settled_lifecycle: settledLifecycle,
    rollup: input.rollup ?? null,
  });
}
