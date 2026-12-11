/** Describe the two work routes and health using the same validators that admit them. */
import { z } from "zod";
import {
  ClusterStoriesRequest, ClusterStoriesResult, DrawStoryPairsRequest, DrawStoryPairsResult, Health, Refusal,
} from "./declare-cluster-contracts";
import type { Settings } from "./declare-cluster-contracts";
import { CLUSTER_PATH, DRAW_PATH, HEALTH_PATH, LEASE_HEADER } from "./declare-cluster-paths";

export function describeClusterRoutes(settings: Settings) {
  const articles = ClusterStoriesRequest.shape.articles.max(settings.max_articles);
  const schemas = {
    ClusterStoriesRequest: ClusterStoriesRequest.safeExtend({ articles }),
    DrawStoryPairsRequest: DrawStoryPairsRequest.safeExtend({ articles }),
    ClusterStoriesResult, DrawStoryPairsResult, Health, Refusal,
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
        { version: "2026-12-11", change: "Report merge-trigger, topology, timing and vector-cache diagnostics." },
        { version: "2026-12-08", change: "Identify the verified native text encoder." },
        { version: "2026-12-06", change: "Expose guarded membership and the bounded draw." },
      ],
    },
    paths: {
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
