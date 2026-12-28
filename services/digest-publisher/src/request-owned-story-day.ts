/** How does a snapshot-bound draft request story projections from the owned listener? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { roundToEven } from "../../../backend/digest-publication/src/round-to-even";
import { AssembleStoryDayRequest } from "../../cluster-stories/src/declare-cluster-contracts";
import { ASSEMBLE_STORY_DAY_VERSION } from "../../cluster-stories/src/declare-cluster-paths";
import { TopStoriesPolicySchema } from "../../cluster-stories/src/declare-top-stories-client-contracts";
import type { OwnedClusterListener } from "../../cluster-stories/src/own-story-services";
import type { PublisherBaseSnapshot } from "./publisher-base-snapshot";
import {
  readVerifiedStoryDraft,
  type VerifiedStoryDraft, type VerifiedStoryHistory,
} from "./prepare-verified-story-draft";
import { verifyStoryDayReply } from "./verify-story-day-reply";
import { verifyStoryRecipeSnapshot } from "./read-committed-story-recipe";
import { requireOwnedStoryConfig } from "./require-owned-story-config";

const SourceConfig = z.object({
  assemble: z.object({ top_stories_api: z.object({
    enabled: z.boolean(), request_timeout_seconds: z.number().positive(),
    max_response_bytes: z.int().positive(),
  }) }),
  ui: z.record(z.string(), z.unknown()),
  placement: z.record(z.string(), z.unknown()),
});
const Watchlist = z.object({ entities: z.array(z.object({
  id: z.string().min(1), display_name: z.string().min(1), aliases: z.array(z.string()),
  status: z.enum(["active", "draft", "retired"]),
})) });
const Taxonomy = z.object({ sections: z.array(z.object({
  id: z.string().min(1), display_name: z.string().min(1),
})) });

export function projectTopStoriesPolicy(value: unknown) {
  const config = SourceConfig.parse(value);
  const policySource = { ...config.ui, ...config.placement };
  return TopStoriesPolicySchema.parse(Object.fromEntries(
    Object.keys(TopStoriesPolicySchema.shape)
      .filter(key => Object.hasOwn(policySource, key)).map(key => [key, policySource[key]]),
  ));
}

export async function projectVerifiedStoryDayRequest(input: {
  snapshot: PublisherBaseSnapshot;
  history: VerifiedStoryHistory;
  draft: VerifiedStoryDraft;
}) {
  const held = readVerifiedStoryDraft(input);
  const { configRoot, history, draft } = held;
  if (draft.day === null || draft.fragment === null) throw new Error("Story draft is incomplete");
  const [config, watchlist, taxonomy] = await Promise.all([
    readFile(join(configRoot, "idhazh.json"), "utf8").then(text => SourceConfig.parse(JSON.parse(text))),
    readFile(join(configRoot, "watchlist.json"), "utf8").then(text => Watchlist.parse(JSON.parse(text))),
    readFile(join(configRoot, "taxonomy.json"), "utf8").then(text => Taxonomy.parse(JSON.parse(text))),
  ]);
  const top = config.assemble.top_stories_api;
  const policy = projectTopStoriesPolicy(config);
  const entries = watchlist.entities.filter(entity => entity.status !== "retired")
    .map(entity => ({ id: entity.id, display_name: entity.display_name, terms: entity.aliases }));
  if (new Set(entries.map(entry => entry.id)).size !== entries.length
    || new Set(taxonomy.sections.map(section => section.id)).size !== taxonomy.sections.length) {
    throw new Error("Story selection configuration repeats an identity");
  }
  const sourceDelivery = draft.runId;
  const fresh = draft.fragment.items.map(item => item.item_id);
  const run = draft.day.runs.find(entry => entry.run_id === sourceDelivery);
  if (!run || fresh.some(id => !draft.day!.items.some(item =>
    item.item_id === id && item.introduced_by_run === run.n))) {
    throw new Error("Story fresh items do not belong to the admitted run");
  }
  return AssembleStoryDayRequest.parse({
    version: ASSEMBLE_STORY_DAY_VERSION,
    date: history.date, now: history.now, prepared_cutoff: history.preparedCutoff,
    publish: history.publish, accepted_base: held.snapshot.baseCommit,
    source_delivery: sourceDelivery, base_dir: history.baseDir,
    published_window_days: history.publishedWindowDays,
    items: draft.day.items.map(item => ({
      item_id: item.item_id, vertical: item.vertical ?? null,
      section_id: item.section_id !== undefined ? item.section_id : item.desk ?? item.vertical ?? null,
      source_url: item.source_url, source_id: item.source_id, source_name: item.source_name,
      title: item.title, summary: item.summary, published_at: item.published_at,
      time_source: item.time_source, band: item.band, truncated: item.truncated,
      rank_score: item.rank_score, introduced_by_run: item.introduced_by_run,
      carried_by: item.carried_by, article_kind: item.article_kind,
      ...(item.source_kind === undefined ? {} : { source_kind: item.source_kind }),
      same_story_as: item.same_story_as, also_covered_by: item.also_covered_by,
      also_ran_earlier: item.also_ran_earlier,
      newsrooms_previous_day: item.newsrooms_previous_day,
      story_newsrooms: item.story_newsrooms,
    })),
    fresh_item_ids: fresh,
    top_stories: top.enabled ? {
      generated_at: draft.day.generated_at,
      watchlist: entries,
      desk_names: Object.fromEntries(taxonomy.sections.map(section => [section.id, section.display_name])),
      policy, request_timeout_ms: Math.max(1, roundToEven(top.request_timeout_seconds * 1000)),
      max_response_bytes: top.max_response_bytes,
    } : null,
  });
}

export async function buildOwnedStoryDayRequest(input: {
  snapshot: PublisherBaseSnapshot;
  history: VerifiedStoryHistory;
  draft: VerifiedStoryDraft;
  cluster: OwnedClusterListener;
}) {
  const { configWorkspace, configRoot, history } = readVerifiedStoryDraft(input);
  await requireOwnedStoryConfig(input.cluster.configDir, configRoot);
  await verifyStoryRecipeSnapshot({
    root: configWorkspace,
    historyRecipeSha256: history.recipeSha256,
    listenerRecipeSha256: input.cluster.expected.recipe_sha256,
    listenerRecipe: input.cluster.recipe,
  });
  return projectVerifiedStoryDayRequest(input);
}

export async function requestOwnedStoryDay(input: {
  snapshot: PublisherBaseSnapshot;
  history: VerifiedStoryHistory;
  draft: VerifiedStoryDraft;
  cluster: OwnedClusterListener;
  timeoutMs?: number;
}) {
  const request = await buildOwnedStoryDayRequest(input);
  const result = await input.cluster.assembleStoryDay(request, input.timeoutMs);
  return verifyStoryDayReply(request, input.cluster.expected, result);
}
