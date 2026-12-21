/** Which checked-out configuration controls native digest assembly? */
import { z } from "zod";
import { SourceConfigSchema, SlugSchema } from "@idhazh/common-contracts";
import { PublisherBaseGit } from "./publisher-base-git";
import type { PublisherBaseControl, PublisherBaseLimits } from "./publisher-base-git";

const App = z.object({
  placement: z.object({
    head_items: z.int().nonnegative().default(20),
    max_desk_in_head: z.int().positive().default(5),
    head_no_repeat: z.int().nonnegative().default(10),
  }).refine(value => value.head_no_repeat <= value.head_items),
  evaluation: z.object({
    band_high_min: z.number().min(0).max(1).default(0.8),
    band_medium_min: z.number().min(0).max(1).default(0.5),
  }).refine(value => value.band_medium_min < value.band_high_min),
  retention: z.object({ image_months: z.int().min(-1).default(-1) }),
});
const Sources = z.object({
  feeds: z.array(SourceConfigSchema),
  retired: z.array(SourceConfigSchema).default([]),
});
const Section = z.object({
  id: SlugSchema, display_name: z.string().trim().min(1),
  floor: z.int().nonnegative().default(0),
  ceiling: z.number().gt(0).max(1).default(1),
});
const Taxonomy = z.union([
  z.object({ sections: z.array(Section) }),
  z.object({ verticals: z.array(Section) }).transform(value => ({ sections: value.verticals })),
]);
const PATHS = ["config/idhazh.json", "config/sources.json", "config/taxonomy.json"] as const;

export async function readDigestAssemblySettings(input: {
  repository: string;
  revision: string;
  control: PublisherBaseControl;
  limits: PublisherBaseLimits;
}) {
  const git = await PublisherBaseGit.fromCheckedOutCommit(
    input.repository, input.revision, input.control, input.limits,
  );
  const entries = await git.entries(PATHS);
  const texts = await Promise.all(PATHS.map(async path => {
    const entry = entries.get(path);
    if (entry == null) throw new Error(`Checked-out revision has no ${path}`);
    return git.read(entry);
  }));
  if (texts.reduce((total, bytes) => total + bytes.length, 0) > input.limits.maxTotalBytes) {
    throw new Error("Assembly configuration exceeds the total byte limit");
  }
  const decode = (bytes: Uint8Array) =>
    JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
  const app = App.parse(decode(texts[0]!));
  const sources = Sources.parse(decode(texts[1]!));
  const taxonomy = Taxonomy.parse(decode(texts[2]!));
  const feeds = [...sources.feeds, ...sources.retired];
  if (new Set(feeds.map(feed => feed.id)).size !== feeds.length
    || new Set(taxonomy.sections.map(section => section.id)).size !== taxonomy.sections.length) {
    throw new Error("Assembly configuration repeats a source or section identity");
  }
  return {
    sourceNames: Object.fromEntries(feeds.map(feed => [feed.id, feed.title])),
    verticalNames: Object.fromEntries(taxonomy.sections.map(section => [section.id, section.display_name])),
    deskBounds: Object.fromEntries(taxonomy.sections.map(({ id, floor, ceiling }) => [id, { floor, ceiling }])),
    legacyPlacement: app.placement,
    bandThresholds: app.evaluation,
    retentionWindowMonths: app.retention.image_months,
  };
}
