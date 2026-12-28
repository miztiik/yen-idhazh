/** How do computed event clusters project reader-facing fold and attribution fields onto today's items? */
import { UtcDay } from "@idhazh/common-contracts/story-draw/contract";
import { z } from "zod";
import { ClusterInputError } from "./cluster-errors";
import { clusterWindow } from "./cluster-window";
import { UtcCutoff } from "./cluster-utc";
import { countStoryNewsrooms } from "./count-story-newsrooms";
import type { StoryNewsrooms } from "./count-story-newsrooms";
import {
  Article, ArticleWindow, AssembleStoryItem, EARLIER_OUTLETS_MAX, ProjectedStoryItem, Recipe,
} from "./declare-cluster-contracts";
import type { Cluster, EarlierStoryProjection, Placement } from "./declare-cluster-contracts";
import { RecipePolicy } from "./declare-cluster-settings";
import type { NewsroomOf } from "./read-feed-newsrooms";
import type { RepresentedWindow } from "./represent-articles";
import { containsPublishedAlnum } from "./story-unicode";
import { toWindowArticle } from "./check-story-admission";

export { EARLIER_OUTLETS_MAX };

export type ProjectableStoryItem = {
  item_id: string;
  source_id: string;
  source_name: string;
  summary: string;
  same_story_as?: string | null;
  also_covered_by?: number | null;
  also_ran_earlier?: readonly EarlierStoryProjection[];
  newsrooms_previous_day?: number | null;
  story_newsrooms?: number | null;
};

export type EarlierProjectionDay = {
  date: string;
  items: readonly { item_id: string; source_id: string; source_name: string; same_story_as?: string | null }[];
};

export function projectStoryGroups(
  items: readonly ProjectableStoryItem[],
  earlier: readonly EarlierProjectionDay[],
  groups: readonly Pick<Cluster, "anchor_item_id" | "member_item_ids" | "full_member_item_ids">[],
  newsroomOf: NewsroomOf = sourceId => sourceId,
): ProjectedStoryItem[] {
  const today = new Map<string, ProjectableStoryItem>();
  for (const item of items) {
    if (today.has(item.item_id)) throw new ClusterInputError("Today items must not repeat item_id");
    today.set(item.item_id, item);
  }
  const past = new Map<string, { date: string; source_name: string }>();
  for (const day of earlier) {
    for (const item of day.items) {
      if (!today.has(item.item_id) && !past.has(item.item_id)) {
        past.set(item.item_id, { date: day.date, source_name: item.source_name });
      }
    }
  }

  const keeper = new Map<string, string | null>();
  const covered = new Map<string, number>();
  const ranEarlier = new Map<string, EarlierStoryProjection[]>();
  const newsroomCounts = new Map<string, StoryNewsrooms>();
  const seenMembers = new Set<string>();

  for (const group of groups) {
    const mine = group.member_item_ids;
    const full = group.full_member_item_ids;
    const before = full.slice(mine.length);
    if (
      mine.length === 0
      || mine[0] !== group.anchor_item_id
      || full.length < mine.length
      || mine.some((id, index) => full[index] !== id)
      || new Set(full).size !== full.length
      || full.some(id => seenMembers.has(id))
      || mine.some(id => !today.has(id))
      || before.some(id => !past.has(id))
    ) {
      throw new ClusterInputError("Story cluster membership does not fit the supplied window");
    }
    for (const id of full) seenMembers.add(id);
    newsroomCounts.set(group.anchor_item_id, countStoryNewsrooms(group, today, earlier, newsroomOf));
    const outlets = new Set(mine.map(id => today.get(id)!.source_name));
    for (const [position, member] of mine.entries()) {
      const mineOutlet = today.get(member)!.source_name;
      keeper.set(member, position === 0 ? null : mine[0]!);
      covered.set(member, outlets.size - (outlets.has(mineOutlet) ? 1 : 0));
      const seenOutlets = new Set<string>();
      const earlierOther: EarlierStoryProjection[] = [];
      const earlierSame: EarlierStoryProjection[] = [];
      for (const other of before) {
        const previous = past.get(other)!;
        if (seenOutlets.has(previous.source_name)) continue;
        seenOutlets.add(previous.source_name);
        const entry: EarlierStoryProjection = {
          date: previous.date,
          item_id: other,
          source_name: previous.source_name,
        };
        if (previous.source_name === mineOutlet) earlierSame.push(entry);
        else earlierOther.push(entry);
      }
      ranEarlier.set(member, [...earlierOther, ...earlierSame].slice(0, EARLIER_OUTLETS_MAX));
    }
  }

  return items.map(item => {
    if (!covered.has(item.item_id)) {
      if (containsPublishedAlnum(item.summary)) {
        return ProjectedStoryItem.parse({
          item_id: item.item_id,
          same_story_as: item.same_story_as ?? null,
          also_covered_by: item.also_covered_by ?? null,
          also_ran_earlier: item.also_ran_earlier ? [...item.also_ran_earlier] : [],
          newsrooms_previous_day: item.newsrooms_previous_day ?? null,
          story_newsrooms: item.story_newsrooms ?? null,
        });
      }
      return ProjectedStoryItem.parse({
        item_id: item.item_id,
        same_story_as: null,
        also_covered_by: null,
        also_ran_earlier: [],
        newsrooms_previous_day: null,
        story_newsrooms: null,
      });
    }
    // Only the kept story has counts: they are filed under its own id, the group's anchor.
    const counts = newsroomCounts.get(item.item_id);
    return ProjectedStoryItem.parse({
      item_id: item.item_id,
      same_story_as: keeper.get(item.item_id) ?? null,
      also_covered_by: covered.get(item.item_id)!,
      also_ran_earlier: ranEarlier.get(item.item_id) ?? [],
      newsrooms_previous_day: counts?.newsrooms_previous_day ?? null,
      story_newsrooms: counts?.story_newsrooms ?? null,
    });
  });
}

const OfflineEarlierDaySchema = z.strictObject({
  date: UtcDay,
  items: z.array(AssembleStoryItem),
});

const OfflineClusterInputSchema = z.strictObject({
  date: UtcDay,
  cutoff: UtcCutoff,
  items: z.array(AssembleStoryItem),
  earlier_days: z.array(OfflineEarlierDaySchema).default([]),
  full_vectors: z.record(z.string(), z.array(z.number().finite()).min(1)),
  title_vectors: z.record(z.string(), z.array(z.number().finite()).min(1)).default({}),
  same_story: RecipePolicy,
  group_identical_titles: z.boolean().default(true),
  allow_undated_same_day: z.boolean().default(true),
  window_hours: z.number().nonnegative().default(36),
  timeout_ms: z.int().positive().default(30_000),
});
export type OfflineClusterInput = z.input<typeof OfflineClusterInputSchema>;

export function clusterPreencodedWindow(rawInput: OfflineClusterInput): {
  projected_items: ProjectedStoryItem[];
  clusters: Cluster[];
} {
  const input = OfflineClusterInputSchema.parse(rawInput);
  const placements = new Map<string, Placement>();
  for (const item of input.items) {
    placements.set(item.item_id, { day: input.date, article: toWindowArticle(item) });
  }
  for (const earlier of input.earlier_days) {
    for (const item of earlier.items) {
      if (!placements.has(item.item_id)) {
        placements.set(item.item_id, { day: earlier.date, article: Article.parse(toWindowArticle(item)) });
      }
    }
  }
  const window = ArticleWindow.parse({
    date: input.date,
    cutoff: input.cutoff,
    articles: [...placements.values()],
  });
  const effectiveWindowHours = input.window_hours > 0 ? input.window_hours : 0.001;
  const recipe = Recipe.parse({
    version: "2026-12-11",
    changelog: [{ version: "2026-12-11", change: "Score pre-encoded offline story windows." }],
    representation: "headline-summary",
    vector_format: "float",
    encoder_preset_file: "config/text-encoder/presets/embeddinggemma-2-onnx-fp32.json",
    policy: input.same_story,
    group_identical_titles: input.group_identical_titles,
    allow_undated_same_day: input.allow_undated_same_day,
    window_hours: effectiveWindowHours,
    inactivity_hours: effectiveWindowHours,
    time_weight: 0,
    draw: {
      pair_budget: 150, slice_width: 0.01, thin_band_half_width: 0.06, coarse_slice_width: 0.04,
      bucket_weights: { fully_dissimilar: 5, lower_thin: 20, middle_coarse: 10, upper_thin: 60, fully_similar: 5 },
      lower_slice_edge_ratio: 0.25, upper_slice_edge_ratio: 0.25, slice_overflow_factor: 1.5,
      min_pairs_per_slice: 3, thresholds_lookback_days: 14,
    },
    histogram_bins: 40,
  });
  const fullVectors = new Map<string, readonly number[]>();
  for (const [id, vec] of Object.entries(input.full_vectors)) fullVectors.set(id, vec);
  const titleVectors = new Map<string, readonly number[]>();
  for (const [id, vec] of Object.entries(input.title_vectors)) titleVectors.set(id, vec);
  const represented: RepresentedWindow = {
    articles: window.articles.filter(({ day, article }) =>
      fullVectors.has(article.item_id)
      && containsPublishedAlnum(article.summary)
      && (article.published_at !== null || (recipe.allow_undated_same_day && day === input.date))),
    fullVectors,
    titleVectors,
    skips: [],
  };
  const clusters = clusterWindow(window, represented, recipe, performance.now() + input.timeout_ms);
  return {
    projected_items: projectStoryGroups(input.items, input.earlier_days, clusters),
    clusters,
  };
}

if (import.meta.main) {
  const payload = JSON.parse(await Bun.stdin.text()) as OfflineClusterInput;
  process.stdout.write(`${JSON.stringify(clusterPreencodedWindow(payload))}\n`);
}
