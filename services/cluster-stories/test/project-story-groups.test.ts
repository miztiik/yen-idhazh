/** Does TypeScript story projection preserve anchor priority, masthead caps, and both ID forms? */
import { describe, expect, test } from "bun:test";
import { deriveDigestItemId, deriveUrlKey } from "@idhazh/common-contracts";
import { toWindowArticle } from "../src/check-story-admission";
import { Article, ArticleWindow, AssembleStoryItem } from "../src/declare-cluster-contracts";
import {
  clusterPreencodedWindow, EARLIER_OUTLETS_MAX, projectStoryGroups,
} from "../src/project-story-groups";
import { mapFeedNewsrooms } from "../src/read-feed-newsrooms";

const DEFAULT_SAME_STORY = {
  cosine_weight: 1,
  floor_min: 0.85,
  match_member_median_min: 0.8,
  guard_member_min: 0.75,
  use_title_vectors: false,
  veto_title_below: 0.55,
  veto_full_ceiling: 0.88,
  match_title_centroid_min: 0.8,
  guard_title_pair_min: 0.65,
  relax_member_min: 0.7,
} as const;

function makeVector(degrees: number, dims = 8): number[] {
  const radians = (degrees * Math.PI) / 180;
  return [Math.cos(radians), Math.sin(radians), ...Array.from({ length: dims - 2 }, () => 0)];
}

function makeItem(overrides: Partial<AssembleStoryItem> & { item_id: string; source_name: string }): AssembleStoryItem {
  const isContentId = overrides.item_id.startsWith("article-");
  return AssembleStoryItem.parse({
    vertical: isContentId ? null : (overrides.vertical ?? "world"),
    section_id: "world",
    source_url: `https://example.test/${overrides.item_id}`,
    source_id: "feed-1",
    title: "Central bank raises benchmark rate",
    summary: "Monetary committee approved a twenty five basis point rate increase today.",
    published_at: "2026-12-06T14:00:00Z",
    time_source: "feed",
    band: "high",
    truncated: false,
    rank_score: 1.0,
    introduced_by_run: 1,
    carried_by: 1,
    ...overrides,
  });
}

describe("projectStoryGroups and clusterPreencodedWindow", () => {
  test("prefers lead-eligible anchor, counts distinct other mastheads, and orders/caps earlier outlets at 3", () => {
    expect(EARLIER_OUTLETS_MAX).toBe(3);

    const lowStronger = makeItem({
      item_id: "world-01",
      source_id: "feed-low",
      source_name: "Low Wire",
      rank_score: 2.5,
      band: "low",
      summary: "Central bank raised its benchmark rate by twenty five basis points today.",
    });
    const highAnchor = makeItem({
      item_id: "world-02",
      source_id: "feed-high-a",
      source_name: "High Paper",
      rank_score: 1.4,
      band: "high",
    });
    const sameMastheadSecondFeed = makeItem({
      item_id: "world-03",
      source_id: "feed-high-b",
      source_name: "High Paper",
      rank_score: 1.1,
      band: "high",
      source_url: "https://example.test/high-paper-second-feed",
    });
    const mediumMember = makeItem({
      item_id: "world-04",
      source_id: "feed-med",
      source_name: "Medium Daily",
      rank_score: 1.2,
      band: "medium",
      summary: "Central bank increased benchmark borrowing rates following inflation data.",
    });

    const earlierItems = [
      makeItem({
        item_id: "world-90",
        source_id: "prev-high",
        source_name: "High Paper",
        published_at: "2026-12-05T20:00:00Z",
        rank_score: 3.0,
      }),
      makeItem({
        item_id: "world-91",
        source_id: "prev-1a",
        source_name: "Earlier One",
        published_at: "2026-12-05T19:00:00Z",
        rank_score: 2.2,
      }),
      makeItem({
        item_id: "world-92",
        source_id: "prev-1b",
        source_name: "Earlier One",
        source_url: "https://example.test/earlier-one-dup-feed",
        published_at: "2026-12-05T18:30:00Z",
        rank_score: 2.1,
      }),
      makeItem({
        item_id: "world-93",
        source_id: "prev-2",
        source_name: "Earlier Two",
        published_at: "2026-12-05T18:00:00Z",
        rank_score: 2.0,
      }),
      makeItem({
        item_id: "world-94",
        source_id: "prev-3",
        source_name: "Earlier Three",
        published_at: "2026-12-05T17:00:00Z",
        rank_score: 1.9,
      }),
      makeItem({
        item_id: "world-95",
        source_id: "prev-4",
        source_name: "Earlier Four",
        published_at: "2026-12-05T16:00:00Z",
        rank_score: 1.8,
      }),
    ];

    const todayItems = [lowStronger, highAnchor, sameMastheadSecondFeed, mediumMember];
    const fullVectors: Record<string, number[]> = {};
    for (const [index, item] of todayItems.entries()) {
      fullVectors[item.item_id] = makeVector(index * 1.5);
    }
    for (const item of earlierItems) {
      fullVectors[item.item_id] = makeVector(0);
    }

    const { projected_items, clusters } = clusterPreencodedWindow({
      date: "2026-12-06",
      cutoff: "2026-12-06T16:00:00Z",
      items: todayItems,
      earlier_days: [{ date: "2026-12-05", items: earlierItems }],
      full_vectors: fullVectors,
      same_story: DEFAULT_SAME_STORY,
      group_identical_titles: true,
      window_hours: 36,
    });

    expect(clusters).toHaveLength(1);
    const cluster = clusters[0]!;
    expect(cluster.anchor_item_id).toBe("world-02");
    expect(cluster.member_item_ids).toEqual(["world-02", "world-04", "world-03", "world-01"]);
    // 3 distinct today mastheads (High Paper, Medium Daily, Low Wire); 2 faithful (High Paper, Medium Daily).
    expect(cluster.total_outlets_today).toBe(3);
    expect(cluster.faithful_outlets_today).toBe(2);
    // 5 distinct earlier mastheads uncapped (High Paper, Earlier One..Four).
    expect(cluster.earlier_outlets_36h).toBe(5);

    const byId = new Map(projected_items.map(entry => [entry.item_id, entry]));
    // High Paper sees 2 other mastheads today; its own earlier High Paper item sorts behind other mastheads and is pushed past the cap of 3!
    expect(byId.get("world-02")).toEqual({
      item_id: "world-02",
      same_story_as: null,
      also_covered_by: 2,
      also_ran_earlier: [
        { date: "2026-12-05", item_id: "world-91", source_name: "Earlier One" },
        { date: "2026-12-05", item_id: "world-93", source_name: "Earlier Two" },
        { date: "2026-12-05", item_id: "world-94", source_name: "Earlier Three" },
      ],
      // Feed ids, not publisher names, name the newsrooms: the two "Earlier One" feeds count twice here.
      newsrooms_previous_day: 6,
      story_newsrooms: 10,
    });
    expect(byId.get("world-03")?.same_story_as).toBe("world-02");
    expect(byId.get("world-03")?.also_covered_by).toBe(2);
    // Low Wire is not among earlier mastheads, so High Paper (highest rank_score among earlier) leads its earlier list!
    expect(byId.get("world-01")?.same_story_as).toBe("world-02");
    expect(byId.get("world-01")?.also_ran_earlier.map(entry => entry.source_name)).toEqual([
      "High Paper",
      "Earlier One",
      "Earlier Two",
    ]);
  });

  test("clears stale grouping fields on placeholder summaries while preserving unvectorized readable items", () => {
    const placeholder = makeItem({
      item_id: "world-10",
      source_name: "Placeholder Desk",
      summary: "...",
      same_story_as: "world-01",
      also_covered_by: 2,
      also_ran_earlier: [{ date: "2026-12-05", item_id: "world-90", source_name: "Old Desk" }],
      newsrooms_previous_day: 3,
      story_newsrooms: 5,
    });
    const unvectorizedReadable = makeItem({
      item_id: "world-11",
      source_name: "Readable Desk",
      summary: "Regulators published the final compliance timetable.",
      same_story_as: null,
      also_covered_by: 1,
      also_ran_earlier: [{ date: "2026-12-05", item_id: "world-91", source_name: "Archive Desk" }],
      newsrooms_previous_day: 2,
      story_newsrooms: 4,
    });

    const projected = projectStoryGroups([placeholder, unvectorizedReadable], [], []);
    expect(projected).toEqual([
      {
        item_id: "world-10",
        same_story_as: null,
        also_covered_by: null,
        also_ran_earlier: [],
        newsrooms_previous_day: null,
        story_newsrooms: null,
      },
      {
        item_id: "world-11",
        same_story_as: null,
        also_covered_by: 1,
        also_ran_earlier: [{ date: "2026-12-05", item_id: "world-91", source_name: "Archive Desk" }],
        newsrooms_previous_day: 2,
        story_newsrooms: 4,
      },
    ]);
  });

  test("counts each newsroom once across today and the latest linked day's whole story, on the kept story only", () => {
    const report = (item_id: string, source_id: string, same_story_as: string | null = null) =>
      ({ item_id, source_id, source_name: source_id, same_story_as });
    const earlier = [
      { date: "2026-12-04", items: [report("world-80", "one"), report("world-81", "two", "world-80"),
        report("world-82", "three", "world-80")] },
      { date: "2026-12-05", items: [report("world-90", "wire-world"), report("world-91", "wire-business", "world-90"),
        report("world-92", "daily", "world-90"), report("world-93", "unrelated")] },
    ];
    const newsroomOf = mapFeedNewsrooms([
      { id: "wire-world", publisher_id: "wire" }, { id: "wire-business", publisher_id: "wire" },
      { id: "daily", publisher_id: null },
    ]);

    const [head, folded] = projectStoryGroups(
      [
        makeItem({ item_id: "world-01", source_id: "wire-world", source_name: "Today Desk" }),
        makeItem({ item_id: "world-02", source_id: "second", source_name: "Second Desk" }),
      ],
      earlier,
      [{
        anchor_item_id: "world-01",
        member_item_ids: ["world-01", "world-02"],
        full_member_item_ids: ["world-01", "world-02", "world-91", "world-80"],
      }],
      newsroomOf,
    );

    // Only world-91 links into 2026-12-05, yet its head and the head's other member count too.
    expect(head!.newsrooms_previous_day).toBe(2);
    // The wire ran it on both days, so it counts once beside the second desk and the daily.
    expect(head!.story_newsrooms).toBe(3);
    expect(folded!.newsrooms_previous_day).toBeNull();
    expect(folded!.story_newsrooms).toBeNull();
  });

  test("records no previous-day count for a story no earlier report links into", () => {
    const [only] = projectStoryGroups(
      [makeItem({ item_id: "world-01", source_name: "Today Desk" })],
      [{ date: "2026-12-05", items: [{ item_id: "world-90", source_id: "wire", source_name: "Wire" }] }],
      [{ anchor_item_id: "world-01", member_item_ids: ["world-01"], full_member_item_ids: ["world-01"] }],
    );
    expect(only!.newsrooms_previous_day).toBeNull();
    expect(only!.story_newsrooms).toBe(1);
  });

  test("preserves both legacy vertical and article-<base32> addresses while rejecting unaddressed IDs", () => {
    const contentId = deriveDigestItemId(deriveUrlKey("https://example.test/rate-decision"));
    const current = makeItem({
      item_id: contentId,
      vertical: null,
      source_url: "https://example.test/rate-decision",
      source_name: "Modern Wire",
    });
    const legacy = makeItem({
      item_id: "world-02",
      vertical: "world",
      source_name: "Legacy Wire",
      published_at: "2026-12-05T14:00:00Z",
    });
    const window = ArticleWindow.parse({
      date: "2026-12-06",
      cutoff: "2026-12-06T16:00:00Z",
      articles: [
        { day: "2026-12-06", article: toWindowArticle(current) },
        { day: "2026-12-05", article: toWindowArticle(legacy) },
      ],
    });
    expect(window.articles.map(entry => [entry.day, entry.article.item_id])).toEqual([
      ["2026-12-06", contentId],
      ["2026-12-05", "world-02"],
    ]);
    expect(window.articles[0]!.article.vertical).toBeNull();
    expect(window.articles[1]!.article.vertical).toBe("world");

    for (const bad of [
      { item_id: "article-01", vertical: null },
      { item_id: "world-01", vertical: null },
      { item_id: "world-01", vertical: "local" },
    ]) {
      expect(() =>
        Article.parse({
          ...toWindowArticle(legacy),
          ...bad,
        }),
      ).toThrow();
    }
  });

  test("refuses malformed cluster groups that fold onto an earlier day or repeat members", () => {
    const today = makeItem({ item_id: "world-01", source_name: "Today Desk" });
    const earlier = { date: "2026-12-05", items: [{ item_id: "world-90", source_id: "past", source_name: "Past Desk" }] };
    expect(() =>
      projectStoryGroups([today], [earlier], [{
        anchor_item_id: "world-90",
        member_item_ids: ["world-90"],
        full_member_item_ids: ["world-90", "world-01"],
      }]),
    ).toThrow("Story cluster membership does not fit the supplied window");
    expect(() =>
      projectStoryGroups([today], [earlier], [{
        anchor_item_id: "world-01",
        member_item_ids: ["world-01"],
        full_member_item_ids: ["world-01", "world-01"],
      }]),
    ).toThrow("Story cluster membership does not fit the supplied window");
  });
});
