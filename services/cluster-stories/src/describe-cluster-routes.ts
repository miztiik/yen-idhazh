/** Describe the work routes and health using the same validators that admit them. */
import { z } from "zod";
import {
  AssembleStoryDayRequest, ClusterStoriesRequest, ClusterStoriesResult,
  DrawStoryPairsRequest, DrawStoryPairsResult, Health, PreparedStoryDay,
  RecordStoryClustersRequest, RecordStoryClustersResult, Refusal,
} from "./declare-cluster-contracts";
import type { Settings } from "./declare-cluster-contracts";
import {
  ASSEMBLE_STORY_DAY_PATH, CLUSTER_PATH, DRAW_PATH, HEALTH_PATH,
  LEASE_HEADER, RECORD_STORY_CLUSTERS_PATH,
} from "./declare-cluster-paths";

export function describeClusterRoutes(settings: Settings) {
  const articles = ClusterStoriesRequest.shape.articles.max(settings.max_articles);
  const items = AssembleStoryDayRequest.shape.items.max(settings.max_articles);
  const schemas = {
    AssembleStoryDayRequest: AssembleStoryDayRequest.safeExtend({ items }),
    ClusterStoriesRequest: ClusterStoriesRequest.safeExtend({ articles }),
    DrawStoryPairsRequest: DrawStoryPairsRequest.safeExtend({ articles }),
    RecordStoryClustersRequest,
    ClusterStoriesResult, DrawStoryPairsResult, PreparedStoryDay,
    RecordStoryClustersResult, Health, Refusal,
  };
  const json = (name: keyof typeof schemas) => ({
    "application/json": { schema: { $ref: `#/components/schemas/${name}` } },
  });
  const refusal = { description: "Safe native refusal", content: json("Refusal") };
  const operation = (request: keyof typeof schemas, result: keyof typeof schemas) => ({
    requestBody: { required: true, content: json(request) },
    responses: {
      200: { description: "Successful Response", content: json(result) },
      403: refusal, 413: refusal, 422: refusal, 500: refusal, 503: refusal,
    },
  });
  return {
    openapi: "3.1.0",
    info: {
      title: settings.host.title, version: settings.host.schema_version,
      "x-schema-changelog": [
        { version: "2026-12-27", change: "Publish score_sha256, the identity of what scores or admits a pair." },
        { version: "2026-12-15", change: "Add leased record-story-clusters ledger operation." },
        { version: "2026-12-11", change: "Add assemble-story-day and report diagnostics, timings, and cache hits." },
        { version: "2026-12-08", change: "Identify the verified native text encoder." },
        { version: "2026-12-06", change: "Expose guarded membership and the bounded draw." },
      ],
    },
    paths: {
      [ASSEMBLE_STORY_DAY_PATH]: { post: operation("AssembleStoryDayRequest", "PreparedStoryDay") },
      [RECORD_STORY_CLUSTERS_PATH]: { post: operation("RecordStoryClustersRequest", "RecordStoryClustersResult") },
      [CLUSTER_PATH]: { post: operation("ClusterStoriesRequest", "ClusterStoriesResult") },
      [DRAW_PATH]: { post: operation("DrawStoryPairsRequest", "DrawStoryPairsResult") },
      [HEALTH_PATH]: { get: { responses: { 200: { description: "Successful Response", content: json("Health") } } } },
    },
    components: {
      securitySchemes: { clusterLease: { type: "apiKey", in: "header", name: LEASE_HEADER } },
      schemas: Object.fromEntries(Object.entries(schemas).map(([name, schema]) => {
        const { $schema: _draft, ...shape } = z.toJSONSchema(schema, { io: "input" });
        return [name, shape];
      })),
    },
    security: [{ clusterLease: [] }],
  };
}
