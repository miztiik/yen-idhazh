/** Private measurement handoffs: summaries are data, never invented digest items. */
import { z } from "zod";

export const REASON_MEASUREMENT_VERSION = "2026-12-21" as const;
const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const NamedDigest = z.strictObject({ path: z.string().min(1), sha256: Sha256 });
const Changelog = z.array(z.strictObject({ version: z.iso.date(), change: z.string().min(1) })).min(1).max(5);
const ArtifactMember = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/)
  .refine(path => path.split("/").every(part => part !== "" && part !== "." && part !== ".."));
export const ReasonMeasurementSettingsSchema = z.strictObject({
  version: z.literal(REASON_MEASUREMENT_VERSION),
  changelog: Changelog,
  budget_minutes: z.number().positive().max(240),
  sample_limit: z.int().positive().max(12),
  source: z.strictObject({
    run_id: z.string().regex(/^[0-9]+$/),
    run_identity: z.string().regex(/^\d{4}-\d{2}-\d{2}-[0-9]+$/),
    run_attempt: z.int().positive(),
    digest_date: z.iso.date(),
    artifact_id: z.string().regex(/^[0-9]+$/),
    artifact_name: z.string().regex(/^[a-z0-9-]+$/),
    snapshot_commit: z.string().regex(/^[0-9a-f]{40}$/),
    draw_member: ArtifactMember,
    receipt_member: ArtifactMember,
  }),
}).refine(value => value.source.run_identity.endsWith(`-${value.source.run_id}`)
  && [value.source.draw_member, value.source.receipt_member].every(path =>
    path.startsWith(`runs/${value.source.run_identity}/${value.source.run_attempt}/${value.source.digest_date}/`)),
  "Source members must belong to the named attempt and digest");
export type ReasonMeasurementSettings = z.infer<typeof ReasonMeasurementSettingsSchema>;
export const ReasonMeasurementCaseSchema = z.strictObject({
  id: z.string().min(1),
  cohort: z.enum(["canary", "drawn"]),
  expected: z.enum(["YES", "NO", "UNCLEAR"]).nullable(),
  left_summary: z.string().min(1),
  right_summary: z.string().min(1),
});
export const ReasonMeasurementInputSchema = z.strictObject({
  version: z.literal(REASON_MEASUREMENT_VERSION),
  changelog: Changelog,
  source: z.strictObject({
    repository: z.string().min(1),
    run_id: z.string().regex(/^[0-9]+$/),
    run_attempt: z.int().positive(),
    digest_date: z.iso.date(),
    artifact_id: z.string().regex(/^[0-9]+$/),
    artifact_name: z.string().min(1),
    draw_member: z.string().min(1),
    draw_sha256: Sha256,
    summaries_member: z.string().min(1).nullable(),
    summaries_sha256: z.array(NamedDigest).min(1),
    canary_sha256: Sha256,
    configuration_sha256: z.array(NamedDigest).min(1),
    snapshot_commit: z.string().regex(/^[0-9a-f]{40}$/).nullable(),
    selection: z.strictObject({
      algorithm: z.literal("sha256-id-ascending"),
      limit: z.int().min(1).max(12),
    }),
  }).refine(source => (source.summaries_member === null) !== (source.snapshot_commit === null),
    "Name either artifact summaries or the historical git snapshot"),
  cases: z.array(ReasonMeasurementCaseSchema).min(1),
}).refine(input => new Set(input.cases.map(one => one.id)).size === input.cases.length,
  "Measurement case identities must be unique");
// readings.jsonl is inseparable from its sibling input.json, which supplies the
// format version, changelog and source identity for every append-only reading.
export const ReasonMeasurementReadingSchema = z.strictObject({
  id: z.string().min(1),
  cohort: z.enum(["canary", "drawn"]),
  variant: z.enum(["old1", "old2", "new", "pressure"]),
  order: z.enum(["file", "swapped"]),
  started_at_ms: z.number().finite().nonnegative(),
  wall_ms: z.number().finite().nonnegative(),
  request: z.record(z.string(), z.json()),
  raw: z.string().nullable(),
  error: z.string().nullable(),
});
export type ReasonMeasurementCase = z.infer<typeof ReasonMeasurementCaseSchema>;
export type ReasonMeasurementInput = z.infer<typeof ReasonMeasurementInputSchema>;
export type ReasonMeasurementReading = z.infer<typeof ReasonMeasurementReadingSchema>;
