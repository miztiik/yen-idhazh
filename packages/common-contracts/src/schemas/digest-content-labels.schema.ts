/** Which content labels and section counts can a current digest record carry? */
import { z } from "zod";
import { PositiveCountSchema, SlugSchema } from "./primitives";

const version = "2026-12-07";
const metadata = {
  version,
  changelog: [{ version, change: "Declare article content labels and served-day section counts." }],
};

export const DigestSectionIdSchema = SlugSchema.nullable();
export const DigestContentLabelsSchema = z.strictObject({
  section_id: DigestSectionIdSchema,
  tags: z.array(SlugSchema).refine(
    tags => new Set(tags).size === tags.length,
    "tags must not repeat a slug",
  ),
}).meta(metadata);

export const DigestSectionListSchema = z.array(z.strictObject({
  id: SlugSchema,
  count: PositiveCountSchema,
})).refine(
  sections => new Set(sections.map(section => section.id)).size === sections.length,
  "sections must not repeat an id",
).meta(metadata);

export type DigestContentLabels = z.infer<typeof DigestContentLabelsSchema>;
export type DigestSectionList = z.infer<typeof DigestSectionListSchema>;
