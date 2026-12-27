/** Which local encoder and which authored entries does classification compare, per config/idhazh.json? */
import { z } from "zod";
import { CommitShaSchema, RelPathSchema, Sha256Schema, SlugSchema, reject } from "../primitives";

const FieldName = z.string().regex(/^[a-z][a-z0-9_]*$/);
const ComparisonGroup = z.strictObject({
  id: SlugSchema,
  source: z.string().regex(/^config\/[a-z0-9]+(?:[._-][a-z0-9]+)*\.json$/),
  entries_key: FieldName,
  id_field: FieldName,
  text_fields: z.array(FieldName).min(1),
  match: z.record(FieldName, z.string().min(1)),
  destination: z.enum(["desk", "lenses", "events", "entities", "comparison_only"]),
  minimum_similarity: z.number().min(-1).max(1).nullable(),
  minimum_similarity_by_id: z.record(SlugSchema, z.number().min(-1).max(1)).nullable(),
  ambiguity_margin: z.number().min(0).max(2).nullable(),
}).superRefine((group, ctx) => {
  if (new Set(group.text_fields).size !== group.text_fields.length) reject(ctx, "text_fields must be unique", ["text_fields"]);
  const assigns = group.destination !== "comparison_only";
  if (assigns !== (group.minimum_similarity !== null)) {
    reject(ctx, "minimum_similarity is required only for assignment destinations", ["minimum_similarity"]);
  }
  if (group.minimum_similarity_by_id !== null && group.destination !== "lenses") {
    reject(ctx, "minimum_similarity_by_id is allowed only for lenses", ["minimum_similarity_by_id"]);
  }
  const choosesOne = group.destination === "desk" || group.destination === "entities";
  if (choosesOne !== (group.ambiguity_margin !== null)) {
    reject(ctx, "ambiguity_margin is required for desk and entities and forbidden elsewhere", ["ambiguity_margin"]);
  }
});

export const ClassificationEncodingSchema = z.strictObject({
  model_id: SlugSchema,
  model_revision: CommitShaSchema,
  asset_directory: RelPathSchema,
  model_file: RelPathSchema,
  tokenizer_file: RelPathSchema,
  model_digests: z.record(RelPathSchema, Sha256Schema),
  dimensions: z.int().min(1),
  max_tokens: z.int().min(1),
  pooling: z.literal("attention-mask-mean"),
  normalization: z.literal("l2"),
  comparison_groups: z.array(ComparisonGroup).min(1),
}).superRefine((encoding, ctx) => {
  for (const file of [encoding.model_file, encoding.tokenizer_file, "config.json"]) {
    if (!Object.hasOwn(encoding.model_digests, file)) reject(ctx, `model_digests must name ${file}`, ["model_digests"]);
  }
  if (encoding.model_file === encoding.tokenizer_file) {
    reject(ctx, "model_file and tokenizer_file must differ", ["tokenizer_file"]);
  }
  const groups = encoding.comparison_groups;
  if (new Set(groups.map((group) => group.id)).size !== groups.length) {
    reject(ctx, "comparison_groups ids must be unique", ["comparison_groups"]);
  }
  const assigned = groups.map((group) => group.destination).filter((name) => name !== "comparison_only");
  if (new Set(assigned).size !== assigned.length) {
    reject(ctx, "assignment destinations must be unique", ["comparison_groups"]);
  }
});
