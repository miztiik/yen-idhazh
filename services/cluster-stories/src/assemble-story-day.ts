/** How does one leased cluster operation prepare today's projected items, leads, and candidate state? */
import { lstat, readFile, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { UtcDay } from "@idhazh/common-contracts/story-draw/contract";
import { z } from "zod";
import { admitFreshReportKeys, toWindowArticle } from "./check-story-admission";
import { ClusterDeadlineError, ClusterInputError, ClusterWorkLimitError } from "./cluster-errors";
import { formatInstantMicros, hoursToMicros, instantMicros } from "./cluster-utc";
import {
  Article, ArticleWindow, ClusterStoriesRequest, ClusterStoriesResult, PreparedStoryDay,
} from "./declare-cluster-contracts";
import type {
  AssembleStoryDayRequest, Placement, Recipe, RecipeIdentity, Settings,
} from "./declare-cluster-contracts";
import { ASSEMBLE_STORY_DAY_VERSION } from "./declare-cluster-paths";
import { compareIdentities } from "./declare-cluster-identity";
import { projectStoryGroups } from "./project-story-groups";
import type { ClusterEncoder } from "./read-cluster-encoder";
import { readCommittedTopStoriesOrigin, requestTopStories } from "./request-top-stories";
import { representArticles } from "./represent-articles";
import { runClusterWork } from "./run-cluster-work";
import {
  deriveStoryClustersRollup, resolveStoryBase, settleStoryClustersCandidate,
} from "./settle-story-clusters-candidate";
import { clusterWindowWithVerification } from "./cluster-window";
import { proposeClusterState } from "./propose-cluster-state";
import { CLUSTER_VERSION } from "./declare-cluster-paths";

const DAY_MS = 86_400_000;
const utf8 = new TextDecoder("utf-8", { fatal: true });

const EarlierDigestItemSchema = z.object({
  item_id: Article.shape.item_id,
  vertical: Article.shape.vertical,
  source_url: Article.shape.source_url,
  source_id: Article.shape.source_id,
  source_name: Article.shape.source_name,
  title: Article.shape.title,
  summary: Article.shape.summary,
  published_at: Article.shape.published_at.default(null),
  time_source: Article.shape.time_source.default(null),
  band: Article.shape.band,
  truncated: z.boolean().default(false),
  rank_score: z.number().finite().nullable().default(null),
  introduced_by_run: Article.shape.introduced_by_run,
  carried_by: z.int().nonnegative().nullable().default(null),
  article_kind: Article.shape.article_kind,
  source_kind: Article.shape.source_kind,
}).transform(item => Article.parse({
  ...item,
  carried_by: item.carried_by !== null && item.carried_by >= 1 ? item.carried_by : 1,
}));

const EarlierDigestDaySchema = z.object({
  date: UtcDay,
  items: z.array(EarlierDigestItemSchema),
});

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

export async function resolveConfinedBaseDir(root: string, baseDirRelPath: string): Promise<{
  realRoot: string;
  baseDir: string;
}> {
  let realRoot: string;
  let realVarRoot: string;
  try {
    realRoot = await realpath(root);
    realVarRoot = await realpath(join(realRoot, "backend", "var"));
  } catch (error) {
    throw new ClusterInputError("Repository var directory is unavailable", { cause: error });
  }
  const segments = baseDirRelPath.split("/");
  if (segments.length < 3 || segments[0] !== "backend" || segments[1] !== "var") {
    throw new ClusterInputError("base_dir must reside inside backend/var");
  }
  let current = realVarRoot;
  for (const segment of segments.slice(2)) {
    if (!segment || segment === "." || segment === ".." || segment.includes("\\")) {
      throw new ClusterInputError("base_dir contains an unsafe segment");
    }
    current = join(current, segment);
    let info;
    try {
      info = await lstat(current);
    } catch (error) {
      throw new ClusterInputError("base_dir does not exist", { cause: error });
    }
    if (info.isSymbolicLink() || !info.isDirectory()) {
      throw new ClusterInputError("base_dir must be a regular directory with no symlinks");
    }
  }
  const rel = relative(realVarRoot, current);
  if (!rel || isAbsolute(rel) || rel.split(sep).includes("..")) {
    throw new ClusterInputError("base_dir escaped backend/var");
  }
  return { realRoot, baseDir: current };
}

export async function readEarlierDigestDays(
  digestRoot: string,
  date: string,
  cutoff: string,
  windowHours: number,
): Promise<{ date: string; items: Article[] }[]> {
  if (windowHours <= 0) return [];
  const todayMs = Date.parse(`${date}T00:00:00Z`);
  const cutoffFloorDay = formatInstantMicros(instantMicros(cutoff) - hoursToMicros(windowHours)).slice(0, 10);
  const floorMs = Date.parse(`${cutoffFloorDay}T00:00:00Z`);
  const reach = Math.max(0, Math.round((todayMs - floorMs) / DAY_MS));
  const found: { date: string; items: Article[] }[] = [];
  for (let back = 1; back <= reach; back++) {
    const stem = new Date(todayMs - back * DAY_MS).toISOString().slice(0, 10);
    const [year, month, day] = stem.split("-");
    const filePath = join(digestRoot, year!, month!, day!, "digest.json");
    let rawBytes: Uint8Array;
    try {
      const info = await lstat(filePath);
      if (!info.isFile()) throw new ClusterInputError("Earlier digest payload must be a regular file");
      rawBytes = await readFile(filePath);
    } catch (error) {
      if (isMissing(error)) continue;
      if (error instanceof ClusterInputError) throw error;
      throw new ClusterInputError("Cannot read earlier digest payload", { cause: error });
    }
    let parsed: z.infer<typeof EarlierDigestDaySchema>;
    try {
      parsed = EarlierDigestDaySchema.parse(JSON.parse(utf8.decode(rawBytes)));
    } catch (error) {
      throw new ClusterInputError("Earlier digest payload failed contract validation", { cause: error });
    }
    if (parsed.date !== stem) {
      throw new ClusterInputError("Earlier digest payload date disagrees with its path");
    }
    found.push(parsed);
  }
  return found;
}

export async function assembleStoryDay(input: {
  root: string;
  configDir?: string;
  request: AssembleStoryDayRequest;
  settings: Settings;
  recipe: Recipe;
  identity: RecipeIdentity;
  encoder: ClusterEncoder;
  topStoriesOrigin?: string;
  operation: OperationMetadata;
  deadline: number;
  signal: AbortSignal;
  cacheDir?: string;
}): Promise<{ result: PreparedStoryDay; articleCount: number; skipCount: number }> {
  const { request, settings, recipe, identity, encoder, operation, deadline, signal, cacheDir } = input;
  const { realRoot, baseDir } = await resolveConfinedBaseDir(input.root, request.base_dir);
  const configDir = input.configDir ?? join(realRoot, "config");

  const base = await resolveStoryBase({
    stateDir: join(baseDir, "state"),
    configDir,
    revision: request.accepted_base,
    day: request.date,
    publishedWindowDays: request.published_window_days,
    now: request.now,
    preparedCutoff: request.prepared_cutoff,
    publish: request.publish,
  });
  signal.throwIfAborted();
  if (performance.now() >= deadline) throw new ClusterDeadlineError("Assemble story day deadline elapsed");

  const earlierDays = await readEarlierDigestDays(
    join(baseDir, "frontend", "public", "digest"),
    request.date,
    base.cutoff,
    recipe.window_hours,
  );

  const placements = new Map<string, Placement>();
  for (const item of request.items) {
    placements.set(item.item_id, { day: request.date, article: toWindowArticle(item) });
  }
  for (const earlier of earlierDays) {
    for (const article of earlier.items) {
      if (!placements.has(article.item_id)) {
        placements.set(article.item_id, { day: earlier.date, article });
      }
    }
  }
  const window = ArticleWindow.parse({
    date: base.date,
    cutoff: base.cutoff,
    articles: [...placements.values()],
  });
  const count = window.articles.length;
  if (count > settings.max_articles || (count * (count - 1)) / 2 > settings.max_pairs) {
    throw new ClusterWorkLimitError("Article window exceeds configured cluster work bounds");
  }

  const freshKeys = admitFreshReportKeys({
    maySettle: base.maySettle,
    items: request.items,
    freshItemIds: new Set(request.fresh_item_ids),
    priorKeys: base.priorKeys,
    activeClusters: base.active.clusters,
    cutoff: base.cutoff,
    recipe,
    settings,
  });

  const clusterRequest = ClusterStoriesRequest.parse({
    date: window.date,
    cutoff: window.cutoff,
    articles: window.articles,
    uuid: {
      accepted_base: base.revision,
      source_delivery: request.source_delivery,
      cutoff: base.cutoff,
      admitted_fresh_keys: freshKeys,
      accepted: base.active,
    },
  });

  const represented = await representArticles(
    clusterRequest, recipe, settings, encoder, operation, deadline, signal, cacheDir,
  );
  let clusterResult: ClusterStoriesResult;
  if (recipe.verification.mode !== "off" && encoder.verifyPairs !== undefined) {
    const verified = await clusterWindowWithVerification(
      clusterRequest,
      represented,
      recipe,
      deadline,
      (pairs, budget) => encoder.verifyPairs!(pairs, budget, operation, signal, deadline - performance.now()),
      encoder.batchVerifyPairs,
    );
    if (performance.now() >= deadline) throw new ClusterDeadlineError("Cluster scorer timed out");
    const candidate = proposeClusterState(clusterRequest, verified.clusters, recipe, settings);
    clusterResult = ClusterStoriesResult.parse({
      version: CLUSTER_VERSION,
      recipe: identity,
      clusters: verified.clusters,
      candidate,
      skips: represented.skips,
      diagnostics: verified.diagnostics,
    });
  } else {
    const scored = await runClusterWork({
      route: "cluster",
      request: clusterRequest,
      represented,
      recipe,
      identity,
      settings,
      expiresAt: performance.timeOrigin + deadline,
    }, signal);
    if ("error" in scored) {
      if (scored.error === "request") throw new ClusterInputError("Cluster scorer rejected request");
      if (scored.error === "internal") throw new Error("Cluster scorer failed");
      throw new ClusterDeadlineError("Cluster scorer timed out");
    }
    if (performance.now() >= deadline) throw new ClusterDeadlineError("Cluster scorer timed out");
    clusterResult = ClusterStoriesResult.parse(scored.result);
  }

  const assessed = new Set(clusterResult.clusters.flatMap(group => group.member_item_ids));
  const fullSkipped = new Set(
    clusterResult.skips.filter(skip => skip.role === "full").map(skip => skip.item_id),
  );
  const todayIds = new Set(request.items.map(item => item.item_id));
  for (const id of assessed) {
    if (fullSkipped.has(id) || !todayIds.has(id)) {
      throw new Error("Cluster result duplicated or misattributed article assessments");
    }
  }
  for (const id of todayIds) {
    if (!assessed.has(id) && !fullSkipped.has(id)) {
      throw new Error("Cluster result lost article assessment");
    }
  }

  const projectedItems = projectStoryGroups(request.items, earlierDays, clusterResult.clusters);

  let topStoriesObservations = null;
  let leads: { item_id: string; reason: string }[] = [];
  if (request.top_stories !== null) {
    const origin = input.topStoriesOrigin ?? await readCommittedTopStoriesOrigin(realRoot);
    topStoriesObservations = await requestTopStories({
      date: request.date,
      items: request.items,
      projectedItems,
      clusters: clusterResult.clusters,
      selection: request.top_stories,
      origin,
      operation,
      signal,
    });
    leads = topStoriesObservations.leads.map(lead => ({ item_id: lead.item_id, reason: lead.reason }));
  }

  const rollup = deriveStoryClustersRollup({
    clusters: clusterResult.clusters,
    skips: clusterResult.skips,
    todayItemIds: todayIds,
    diagnostics: clusterResult.diagnostics,
  });
  const candidateClusterState = settleStoryClustersCandidate({
    base,
    candidate: clusterResult.candidate,
    recipeSha256: identity.recipe_sha256,
    maxLifecycleEntries: settings.max_lifecycle_entries,
    groupingEligibleItemIds: [...assessed].sort(compareIdentities),
    projectedItems,
    rollup,
  });

  return {
    result: PreparedStoryDay.parse({
      version: ASSEMBLE_STORY_DAY_VERSION,
      recipe: identity,
      date: request.date,
      same_story_floor_applied: recipe.policy.floor_min,
      projected_items: projectedItems,
      leads,
      candidate_cluster_state: candidateClusterState,
      top_stories_observations: topStoriesObservations,
      diagnostics: clusterResult.diagnostics,
    }),
    articleCount: count,
    skipCount: clusterResult.skips.length,
  };
}
