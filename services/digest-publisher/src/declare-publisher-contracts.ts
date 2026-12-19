/** What may an operator ask the digest publisher, and what evidence does it return? */
import { z } from "zod";
import { WriterIdentitySchema } from "@idhazh/common-contracts";
import { DeliveryPathSchema } from "@idhazh/data-delivery";

export const DIGEST_PUBLISH_ROUTE_VERSION = "2026-12-19" as const;
export const DIGEST_PUBLISH_VERSION = "2026-12-19" as const;
export const DIGEST_PUBLISH_PATH = `/api/${DIGEST_PUBLISH_ROUTE_VERSION}/publish-digest-day`;
export const DIGEST_PUBLISH_HEALTH_PATH = `/api/${DIGEST_PUBLISH_ROUTE_VERSION}/get-digest-publisher-health`;
export const DIGEST_PUBLISH_SCHEMA_PATH = `/api/${DIGEST_PUBLISH_ROUTE_VERSION}/get-digest-publisher-schema`;

const version = z.literal(DIGEST_PUBLISH_VERSION);
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const commit = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
const sourceRunId = z.string().regex(/^[1-9][0-9]*$/);
const count = z.int().nonnegative();
const meta = {
  version: DIGEST_PUBLISH_VERSION,
  readCompatibility: "current_only; the private publisher and its caller change together",
  changelog: [{ version: DIGEST_PUBLISH_VERSION, change: "Declare the native digest publication command and result." }],
};

export const PublishDigestRequestSchema = z.union([
  z.strictObject({ source: z.literal("current"), mode: z.literal("publish") }),
  z.strictObject({
    source: z.literal("retained"), source_run_id: sourceRunId,
    mode: z.enum(["check-only", "publish"]),
  }),
]).meta(meta);
export type PublishDigestRequest = z.infer<typeof PublishDigestRequestSchema>;

export const PublishDigestResultSchema = z.strictObject({
  version,
  status: z.enum(["landed", "already-on-main", "no-changes", "checked-only"]),
  date: z.iso.date(),
  source_run_id: sourceRunId,
  source_attempt: z.int().positive(),
  source_revision: commit,
  items_planned: count,
  items_published: count,
  items_failed: count,
  observed_tip: commit.nullable(),
  receipt_sha256: digest,
}).superRefine((result, context) => {
  if ((result.status === "checked-only") !== (result.observed_tip === null)) {
    context.addIssue({ code: "custom", path: ["observed_tip"], message: "Only check-only has no observed tip" });
  }
  if (result.items_published + result.items_failed > result.items_planned) {
    context.addIssue({ code: "custom", path: ["items_planned"], message: "Published and failed items cannot exceed the plan" });
  }
}).meta(meta);
export type PublishDigestResult = z.infer<typeof PublishDigestResultSchema>;

export const PublishDigestRefusalSchema = z.strictObject({
  version,
  status: z.literal("refused"),
  code: z.enum(["INPUT", "CHECK", "CANCELLED", "DELIVERY", "UNCONFIRMED"]),
  candidate_commit: commit.optional(),
}).superRefine((refusal, context) => {
  if ((refusal.code === "UNCONFIRMED") !== (refusal.candidate_commit !== undefined)) {
    context.addIssue({ code: "custom", path: ["candidate_commit"], message: "Only an unconfirmed attempt names its candidate" });
  }
}).meta(meta);
export type PublishDigestRefusal = z.infer<typeof PublishDigestRefusalSchema>;

const baseline = z.strictObject({ mode: z.literal("100644"), oid: commit });
const receiptWrite = z.strictObject({
  path: DeliveryPathSchema, sha256: digest, kind: z.enum(["add", "replace"]),
});
const receiptDelete = z.strictObject({ path: DeliveryPathSchema, baseline });
export const PublishDigestReceiptSchema = z.strictObject({
  version,
  writer: WriterIdentitySchema,
  base_commit: commit,
  writes: z.array(receiptWrite),
  deletions: z.array(receiptDelete),
}).superRefine((receipt, context) => {
  const writes = receipt.writes.map(write => write.path);
  const deletions = receipt.deletions.map(deletion => deletion.path);
  if (writes.some((path, index) => index > 0 && path <= writes[index - 1]!)) {
    context.addIssue({ code: "custom", path: ["writes"], message: "Writes must have unique, sorted paths" });
  }
  if (deletions.some((path, index) => index > 0 && path <= deletions[index - 1]!)
    || deletions.some(path => writes.includes(path))) {
    context.addIssue({ code: "custom", path: ["deletions"], message: "Deletions must have unique, sorted, disjoint paths" });
  }
  if (receipt.deletions.some(deletion => deletion.baseline.oid.length !== receipt.base_commit.length)) {
    context.addIssue({ code: "custom", path: ["deletions"], message: "Deletion baselines must use the base object format" });
  }
}).meta(meta);
export type PublishDigestReceipt = z.infer<typeof PublishDigestReceiptSchema>;

export function describeDigestPublisherRoutes() {
  const reference = (name: string) => ({ $ref: `#/components/schemas/${name}` });
  const content = (name: string) => ({ "application/json": { schema: reference(name) } });
  return {
    openapi: "3.1.0",
    info: { title: "Digest publisher", version: DIGEST_PUBLISH_ROUTE_VERSION },
    paths: {
      [DIGEST_PUBLISH_PATH]: { post: {
        requestBody: { required: true, content: content("PublishDigestRequest") },
        responses: {
          200: { description: "Published or checked", content: content("PublishDigestResult") },
          422: { description: "Publication refused", content: content("PublishDigestRefusal") },
        },
      } },
      [DIGEST_PUBLISH_HEALTH_PATH]: { get: { responses: { 200: { description: "Publisher health" } } } },
      [DIGEST_PUBLISH_SCHEMA_PATH]: { get: { responses: { 200: { description: "OpenAPI document" } } } },
    },
    components: { schemas: {
      PublishDigestRequest: z.toJSONSchema(PublishDigestRequestSchema),
      PublishDigestResult: z.toJSONSchema(PublishDigestResultSchema),
      PublishDigestRefusal: z.toJSONSchema(PublishDigestRefusalSchema),
      PublishDigestReceipt: z.toJSONSchema(PublishDigestReceiptSchema),
    } },
  };
}
