/** Do the curated sources, vocabulary and watchlist name every field, and only refer to what they declare? */
import { SourcesCatalogSchema, type SourcesCatalog } from "@idhazh/common-contracts/config-files/sources-catalog";
import { WatchlistSchema, type Watchlist } from "@idhazh/common-contracts/config-files/watchlist";
import type { z } from "zod";
import { TaxonomyConfigSchema } from "../../../text-analysis-caller/src/contracts/taxonomy-tasks.schema";
import { type ConfigCheck, holdValue, refuse, requireThat } from "../declare-config-check";
import { findUnnamedKnobs } from "../find-unnamed-knobs";
import type { ConfigTree } from "../read-config-tree";

type Taxonomy = z.infer<typeof TaxonomyConfigSchema>;

/** Read one curated file, and refuse it when a record leaves a field to its default. */
async function holdNamed<Output>(
  tree: ConfigTree, file: string, schema: z.ZodType<Output>, exempt?: ReadonlySet<string>,
): Promise<Output> {
  const value = await tree.json(file);
  const held = holdValue(file, schema, value);
  const unnamed = findUnnamedKnobs(schema, value, exempt);
  requireThat(unnamed.length === 0, file, `does not name ${unnamed.slice(0, 8).join(", ")}`);
  return held;
}

/** Every live feed reaches the run through a registered, active source tier. */
function checkSourceTiers(taxonomy: Taxonomy, sources: SourcesCatalog, watchlist: Watchlist): void {
  const active = new Set(taxonomy.source_tiers.filter((tier) => tier.status === "active").map((tier) => tier.id));
  const preferred = taxonomy.default_entity_tier;
  requireThat(preferred != null && active.has(preferred), "taxonomy.json",
    "default_entity_tier must name a registered, active source tier");
  for (const feed of [...sources.feeds, ...sources.retired]) {
    requireThat(feed.status === "retired" || active.has(feed.tier), "sources.json",
      `source ${feed.id} tier ${feed.tier} is not active and registered`);
  }
  for (const entity of watchlist.entities) {
    for (const feed of entity.feeds) {
      if (entity.status === "retired" || feed.status === "retired" || active.has(feed.tier)) continue;
      refuse("watchlist.json", `entity ${entity.id} feed ${feed.id} tier ${feed.tier} is not active and registered`);
    }
  }
}

/** What the current vocabulary and watchlist must hold for tagging and the stance gate to do their work. */
function checkCommittedContent(taxonomy: Taxonomy, watchlist: Watchlist): void {
  const offered = <Entry extends { status: string }>(entries: readonly Entry[]) =>
    entries.filter((entry) => entry.status === "active");
  for (const [kind, entries] of [["tag", taxonomy.tags ?? taxonomy.lenses ?? []], ["event", taxonomy.events]] as const) {
    requireThat(offered(entries).length > 0, "taxonomy.json", `offers no ${kind}`);
    for (const entry of offered(entries)) {
      requireThat(entry.keywords.length > 0, "taxonomy.json", `${kind} ${entry.id} carries no keywords`);
    }
  }
  for (const kind of offered(taxonomy.article_kinds)) {
    requireThat(kind.opens_stance_gate, "taxonomy.json", `article kind ${kind.id} leaves the stance gate closed`);
  }
  requireThat(watchlist.entities.length > 0, "watchlist.json", "an empty watchlist caps entity coverage at zero");
  for (const entity of watchlist.entities) {
    requireThat(entity.kind === "organisation", "watchlist.json", `entity ${entity.id} is a subject, and none is curated yet`);
    requireThat(entity.aliases.length > 0, "watchlist.json", `entity ${entity.id} has no alias, so nothing matches it`);
  }
}

export const sourceRegistryCheck: ConfigCheck = {
  name: "source registries",
  files: () => ["sources.json", "taxonomy.json", "watchlist.json"],
  async run(tree) {
    const sources = await holdNamed(tree, "sources.json", SourcesCatalogSchema);
    // `sections` and `tags` are the current spellings; the older pair stays readable and unused.
    const taxonomy = await holdNamed(tree, "taxonomy.json", TaxonomyConfigSchema, new Set(["verticals", "lenses"]));
    const watchlist = await holdNamed(tree, "watchlist.json", WatchlistSchema);
    checkSourceTiers(taxonomy, sources, watchlist);
    checkCommittedContent(taxonomy, watchlist);
  },
};
