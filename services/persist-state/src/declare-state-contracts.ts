/** What does a snapshot manifest hold, and what may a caller ask the state API? */
import { z } from "zod";
import { CountSchema, DateStampSchema, MonthStampSchema, RelPathSchema, Sha256Schema } from "@idhazh/common-contracts";
import { readReleaseAsset, readSnapshotFile, SNAPSHOT_ASSET_KINDS, SNAPSHOT_ID_PATTERN } from "./name-state-assets";

export const STATE_CONTRACT_VERSION = "2026-12-27" as const;
// GitHub refuses a release asset of 2 GiB or more.
export const MAX_ASSET_BYTES = 2 ** 31 - 1;
// Two kept snapshots of this size stay well under GitHub's 1,000 assets per release.
export const MAX_SNAPSHOT_ASSETS = 400;

const meta = (change: string, readCompatibility = "current_only; the workflow caller and the API change together") => ({
  version: STATE_CONTRACT_VERSION,
  readCompatibility,
  changelog: [{ version: STATE_CONTRACT_VERSION, change }],
});
const STORED = "Current state is written without consumed_facts; valid historical arrays are removed while invalid values are refused.";

export const SnapshotIdSchema = z.string().regex(SNAPSHOT_ID_PATTERN);

export const EncoderRecipeSchema = z.strictObject({
  preset: z.string().min(1).max(256),
  event_prefix: z.string().max(1024),
  topic_prefix: z.string().max(1024),
  dimensions: z.int().positive(),
  precision: z.enum(["float32", "float16"]),
});

const SnapshotStateShape = {
  lifecycle_settings: z.record(
    z.string().regex(/^[a-z][a-z0-9_]{0,63}$/), z.union([z.number(), z.boolean(), z.string().max(256)]),
  ),
  story_days: z.strictObject({
    covered: z.array(DateStampSchema).max(10_000),
    missing: z.array(DateStampSchema).max(10_000),
  }),
  integrity: z.enum(["valid", "invalid"]),
  input_coverage: z.enum(["complete", "partial"]),
  unresolved_count: CountSchema,
};

const LegacyConsumedFactsSchema = z.array(z.int().positive()).max(10_000);

/** Remove only the validated retired story-fact index from historical state reads. */
export function retireLegacyConsumedFacts(value: unknown): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
  const state = value as Record<string, unknown>;
  if (!Object.hasOwn(state, "consumed_facts")) return value;
  if (!LegacyConsumedFactsSchema.safeParse(state.consumed_facts).success) return value;
  const { consumed_facts: _retired, ...current } = state;
  return current;
}

export const SnapshotAssetSchema = z.strictObject({
  name: z.string().max(200),
  kind: z.enum(SNAPSHOT_ASSET_KINDS),
  sha256: Sha256Schema,
  bytes: CountSchema.max(MAX_ASSET_BYTES),
}).refine(asset => {
  const named = readReleaseAsset(asset.name);
  return named !== null && named.kind === asset.kind && named.sha256 === asset.sha256;
}, { message: "an asset name carries its kind and content hash", path: ["name"] });
export type SnapshotAsset = z.infer<typeof SnapshotAssetSchema>;

export const SnapshotManifestSchema = z.strictObject({
  schema_version: z.literal(STATE_CONTRACT_VERSION),
  snapshot_id: SnapshotIdSchema,
  base_snapshot_id: SnapshotIdSchema.nullable(),
  created_at: z.iso.datetime(),
  encoder: EncoderRecipeSchema,
  ...SnapshotStateShape,
  assets: z.array(SnapshotAssetSchema).max(MAX_SNAPSHOT_ASSETS),
}).refine(manifest => new Set(manifest.assets.map(asset => readReleaseAsset(asset.name)?.name)).size === manifest.assets.length, {
  message: "a snapshot holds one asset for each file", path: ["assets"],
}).meta(meta("Retire the orphan consumed story-fact index from snapshot manifests.", STORED));
export type SnapshotManifest = z.infer<typeof SnapshotManifestSchema>;

const SnapshotFileNameSchema = z.string().max(64).refine(name => readSnapshotFile(name) !== null, "not a snapshot file name");

/** What the next manifest will hold, kept beside the loaded files for the caller to edit before it publishes. */
export const SnapshotDraftSchema = z.strictObject({
  version: z.literal(STATE_CONTRACT_VERSION),
  head_snapshot_id: SnapshotIdSchema.nullable(),
  base_snapshot_id: SnapshotIdSchema.nullable(),
  // Null only after an empty start, until the caller names the recipe that made its vectors.
  encoder: EncoderRecipeSchema.nullable(),
  ...SnapshotStateShape,
  // Files in this directory that become assets.
  files: z.array(SnapshotFileNameSchema).max(MAX_SNAPSHOT_ASSETS),
  // Assets of the base this run did not download and keeps unchanged; removing one drops it.
  carried_files: z.array(SnapshotFileNameSchema).max(MAX_SNAPSHOT_ASSETS),
}).refine(draft => new Set([...draft.files, ...draft.carried_files]).size === draft.files.length + draft.carried_files.length, {
  message: "each file is listed once", path: ["files"],
}).refine(draft => draft.base_snapshot_id !== null || draft.carried_files.length === 0, {
  message: "only a base snapshot has files to carry", path: ["carried_files"],
}).meta(meta("Retire the orphan consumed story-fact index from snapshot drafts.", STORED));
export type SnapshotDraft = z.infer<typeof SnapshotDraftSchema>;

export const LoadStateSnapshotRequestSchema = z.strictObject({
  version: z.literal(STATE_CONTRACT_VERSION),
  cold_months: z.array(MonthStampSchema).max(120).default([]),
  // Set by a named workflow input only: without it a run with no usable snapshot fails.
  allow_empty_start: z.boolean().default(false),
  // A directory an earlier load returned, to add cold months to it.
  directory: RelPathSchema.nullable().default(null),
}).meta(meta("Declare the snapshot load API."));
export type LoadStateSnapshotRequest = z.infer<typeof LoadStateSnapshotRequestSchema>;

export const LoadStateSnapshotResultSchema = z.strictObject({
  version: z.literal(STATE_CONTRACT_VERSION),
  directory: RelPathSchema,
  // The base: the manifest the files came from, or null after an empty start.
  manifest: SnapshotManifestSchema.nullable(),
  // The newest manifest seen, even when it is broken; publish names it.
  head: SnapshotIdSchema.nullable(),
  used_previous: z.boolean(),
  downloaded_bytes: CountSchema,
}).meta(meta("Declare the snapshot load API."));
export type LoadStateSnapshotResult = z.infer<typeof LoadStateSnapshotResultSchema>;

export const PublishStateSnapshotRequestSchema = z.strictObject({
  version: z.literal(STATE_CONTRACT_VERSION),
  directory: RelPathSchema,
  head: SnapshotIdSchema.nullable(),
}).meta(meta("Declare the snapshot publication API."));
export type PublishStateSnapshotRequest = z.infer<typeof PublishStateSnapshotRequestSchema>;

export const PublishStateSnapshotResultSchema = z.strictObject({
  version: z.literal(STATE_CONTRACT_VERSION),
  manifest: SnapshotManifestSchema,
}).meta(meta("Declare the snapshot publication API."));
export type PublishStateSnapshotResult = z.infer<typeof PublishStateSnapshotResultSchema>;

export const StateRefusalCodeSchema = z.enum([
  "STATE_INVALID_REQUEST",
  "STATE_BODY_TOO_LARGE",
  "STATE_MISSING",
  "STATE_UNUSABLE",
  "STATE_HEAD_MOVED",
  "STATE_SNAPSHOT_INVALID",
  "STATE_LOAD_FAILED",
  "STATE_PUBLISH_FAILED",
  "STATE_STARTUP_FAILED",
]);
export type StateRefusalCode = z.infer<typeof StateRefusalCodeSchema>;

export const StateRefusalSchema = z.strictObject({
  version: z.literal(STATE_CONTRACT_VERSION),
  status: z.literal("refused"),
  code: StateRefusalCodeSchema,
}).meta(meta("Declare safe refusals."));

export const StateHealthSchema = z.strictObject({
  version: z.literal(STATE_CONTRACT_VERSION),
  status: z.literal("ok"),
  release_tag: z.string().min(1),
  snapshots_kept: z.int().positive(),
}).meta(meta("Declare health."));
export type StateHealth = z.infer<typeof StateHealthSchema>;
