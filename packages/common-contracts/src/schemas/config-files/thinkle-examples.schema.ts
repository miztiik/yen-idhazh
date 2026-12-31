/** What may config/thinkle/thinkle-examples.json declare? */
import { z } from "zod";
import { NonEmptySchema, SchemaVersionSchema } from "../primitives";

export const ThinkleExampleSchema = z.strictObject({
  item: NonEmptySchema.describe("A made-up news item."),
  cast: z.array(z.strictObject({ from: NonEmptySchema, to: NonEmptySchema }))
    .describe("The real names, and what each becomes in the world."),
  folly: NonEmptySchema,
  title: NonEmptySchema,
  a: NonEmptySchema,
  b: NonEmptySchema,
  hidden: NonEmptySchema,
});
export type ThinkleExample = z.infer<typeof ThinkleExampleSchema>;

export const ThinkleExamplesSchema = z.strictObject({
  version: SchemaVersionSchema,
  changelog: z.array(z.strictObject({ version: SchemaVersionSchema, change: NonEmptySchema })).min(1),
  examples: z.array(ThinkleExampleSchema).min(1).describe("The writing prompt shows one of these per call."),
});
export type ThinkleExamples = z.infer<typeof ThinkleExamplesSchema>;
