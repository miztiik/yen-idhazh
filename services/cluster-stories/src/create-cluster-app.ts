/** Guard each leased route, then run at most one bounded cluster operation. */
import { timingSafeEqual } from "node:crypto";
import { createRootContext, writeTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { CommandBodyError, InvalidUtf8BodyError } from "@idhazh/serve-pipeline-apis/operator-command";
import { assembleStoryDay } from "./assemble-story-day";
import {
  ClusterDeadlineError, ClusterEncoderError, ClusterInputError,
  ClusterTopStoriesError, ClusterWorkLimitError,
} from "./cluster-errors";
import {
  AssembleStoryDayRequest, ClusterStoriesRequest, ClusterStoriesResult,
  DrawStoryPairsRequest, DrawStoryPairsResult, Health, RecordStoryClustersRequest, Refusal,
} from "./declare-cluster-contracts";
import type { ClusterErrorCode, Recipe, RecipeIdentity, Settings } from "./declare-cluster-contracts";
import {
  ASSEMBLE_STORY_DAY_PATH, CLUSTER_PATH, CLUSTER_VERSION, DRAW_PATH,
  HEALTH_PATH, LEASE_HEADER, RECORD_STORY_CLUSTERS_PATH, SCHEMA_PATH,
} from "./declare-cluster-paths";
import { describeClusterRoutes } from "./describe-cluster-routes";
import { clusterRequestContext, emitClusterEvent } from "./emit-cluster-event";
import type { ClusterEncoder } from "./read-cluster-encoder";
import { readClusterRequest } from "./read-cluster-request";
import { recordStoryClusters } from "./record-story-clusters";
import { representArticles } from "./represent-articles";
import { runClusterWork } from "./run-cluster-work";
import type { ClusterWork } from "./run-cluster-work";
import { clusterWindowWithVerification } from "./cluster-window";
import { proposeClusterState } from "./propose-cluster-state";

const methods = new Map([
  [ASSEMBLE_STORY_DAY_PATH, "POST"],
  [RECORD_STORY_CLUSTERS_PATH, "POST"],
  [CLUSTER_PATH, "POST"],
  [DRAW_PATH, "POST"],
  [HEALTH_PATH, "GET"],
  [SCHEMA_PATH, "GET"],
]);

export function createClusterApp(input: {
  settings: Settings; recipe: Recipe; identity: RecipeIdentity; encoder: ClusterEncoder; lease: string;
  context?: OperationMetadata; cacheDir?: string; root?: string; configDir?: string; topStoriesOrigin?: string;
}) {
  const { settings, recipe, encoder, identity, cacheDir, root, configDir, topStoriesOrigin } = input;
  const lease = Buffer.from(input.lease, "ascii");
  const context = input.context ?? createRootContext();
  if (!/^[\x00-\x7f]+$/.test(input.lease) || lease.length !== settings.lease_bytes * 2) {
    throw new Error("A private cluster lease is required");
  }
  const { host, port } = settings.host.listener;
  const address = host === "::1" ? "[::1]" : host;
  const allowedHosts = new Set([address, `${address}:${port}`]);
  const schema = describeClusterRoutes(settings);
  let task: Promise<Response> | undefined;
  let failed = false, closing = false, ready = false;
  const shutdown = new AbortController();

  const headers = (operation: OperationMetadata, extra?: Record<string, string>) =>
    ({ "Cache-Control": "no-store", ...writeTraceContext(operation), ...extra });
  const refuse = (operation: OperationMetadata, code: ClusterErrorCode, status: number, extra?: Record<string, string>) => {
    emitClusterEvent(operation, { phase: "refused", code });
    return Response.json(Refusal.parse({ version: CLUSTER_VERSION, status: "refused", code }),
      { status, headers: headers(operation, extra) });
  };
  // The caller left, or the listener is closing: not an encoder failure, and no one is left to read the reply.
  const left = (operation: OperationMetadata) => {
    emitClusterEvent(operation, { phase: "failed", code: "CLIENT_LEFT" });
    return new Response(null, { status: 499, headers: headers(operation) });
  };

  async function execute(request: Request, path: string, operation: OperationMetadata, started: number) {
    let body: unknown;
    try {
      body = await readClusterRequest(request, settings,
        () => emitClusterEvent(operation, { phase: "failed", code: "INPUT_TIMEOUT" }));
    } catch (error) {
      if (request.signal.aborted) {
        emitClusterEvent(operation, { phase: "failed", code: "INVALID_REQUEST" });
        return new Response(null, { status: 422, headers: headers(operation) });
      }
      if (error instanceof InvalidUtf8BodyError) return refuse(operation, "UNSUPPORTED_MEDIA", 422);
      if (error instanceof CommandBodyError) return refuse(operation, error.reason, error.status === 413 ? 413 : 422);
      if (error instanceof SyntaxError) return refuse(operation, "INVALID_REQUEST", 422);
      throw error;
    }

    const deadline = performance.now() + settings.request_timeout_ms;
    const gone = AbortSignal.any([request.signal, shutdown.signal]);
    const signal = AbortSignal.any([gone, AbortSignal.timeout(settings.request_timeout_ms)]);

    if (path === RECORD_STORY_CLUSTERS_PATH) {
      const parsed = RecordStoryClustersRequest.safeParse(body);
      if (!parsed.success) return refuse(operation, "INVALID_REQUEST", 422);
      try {
        const result = await recordStoryClusters({
          root: root ?? process.cwd(),
          configDir,
          request: parsed.data,
          identity,
        });
        const encoded = JSON.stringify(result);
        if (Buffer.byteLength(encoded) > settings.max_response_bytes) {
          return refuse(operation, "RESPONSE_TOO_LARGE", 500);
        }
        emitClusterEvent(operation, {
          phase: "completed",
          articles: parsed.data.completed_item_ids.length,
          skips: 0,
          elapsed_ms: performance.now() - started,
        });
        return new Response(encoded, { headers: headers(operation, { "Content-Type": "application/json" }) });
      } catch (error) {
        if (gone.aborted) return left(operation);
        if (error instanceof ClusterInputError) return refuse(operation, "INVALID_REQUEST", 422);
        throw error;
      }
    }

    if (path === ASSEMBLE_STORY_DAY_PATH) {
      const parsed = AssembleStoryDayRequest.safeParse(body);
      if (!parsed.success) return refuse(operation, "INVALID_REQUEST", 422);
      if (parsed.data.items.length > settings.max_articles) return refuse(operation, "WORK_LIMIT", 422);
      try {
        const prepared = await assembleStoryDay({
          root: root ?? process.cwd(),
          configDir,
          request: parsed.data,
          settings,
          recipe,
          identity,
          encoder,
          topStoriesOrigin,
          operation,
          deadline,
          signal,
          cacheDir,
        });
        const encoded = JSON.stringify(prepared.result);
        if (Buffer.byteLength(encoded) > settings.max_response_bytes) {
          return refuse(operation, "RESPONSE_TOO_LARGE", 500);
        }
        emitClusterEvent(operation, {
          phase: "completed",
          articles: prepared.articleCount,
          skips: prepared.skipCount,
          elapsed_ms: performance.now() - started,
          encode_elapsed_ms: prepared.result.diagnostics.encode_elapsed_ms,
          cluster_elapsed_ms: prepared.result.diagnostics.cluster_elapsed_ms,
          verify_elapsed_ms: prepared.result.diagnostics.verify_elapsed_ms,
          vector_cache_hits: prepared.result.diagnostics.vector_cache_hits,
        });
        return new Response(encoded, { headers: headers(operation, { "Content-Type": "application/json" }) });
      } catch (error) {
        if (gone.aborted) return left(operation);
        if (error instanceof ClusterWorkLimitError) return refuse(operation, "WORK_LIMIT", 422);
        if (error instanceof ClusterInputError) return refuse(operation, "INVALID_REQUEST", 422);
        if (error instanceof ClusterTopStoriesError) return refuse(operation, "TOP_STORIES_FAILED", 503);
        if (signal.aborted || error instanceof ClusterDeadlineError || error instanceof ClusterEncoderError) {
          failed = true;
          return refuse(operation, "ENCODER_FAILED", 503);
        }
        throw error;
      }
    }

    let work: ClusterWork;
    if (path === DRAW_PATH) {
      const parsed = DrawStoryPairsRequest.safeParse(body);
      if (!parsed.success) return refuse(operation, "INVALID_REQUEST", 422);
      work = { route: "draw", request: parsed.data };
    } else {
      const parsed = ClusterStoriesRequest.safeParse(body);
      if (!parsed.success) return refuse(operation, "INVALID_REQUEST", 422);
      work = { route: "cluster", request: parsed.data };
    }
    const count = work.request.articles.length;
    if (count > settings.max_articles || count * (count - 1) / 2 > settings.max_pairs) {
      return refuse(operation, "WORK_LIMIT", 422);
    }
    try {
      const represented = await representArticles(
        work.request, recipe, settings, encoder, operation, deadline, signal, cacheDir,
      );
      if (work.route === "cluster" && recipe.verification.mode !== "off" && encoder.verifyPairs !== undefined) {
        const verified = await clusterWindowWithVerification(
          work.request,
          represented,
          recipe,
          deadline,
          (pairs, budget) => encoder.verifyPairs!(pairs, budget, operation, signal, deadline - performance.now()),
          encoder.batchVerifyPairs,
        );
        if (performance.now() >= deadline) throw new ClusterDeadlineError("Cluster scorer timed out");
        const candidate = proposeClusterState(work.request, verified.clusters, recipe, settings);
        const result = ClusterStoriesResult.parse({
          version: CLUSTER_VERSION,
          recipe: identity,
          clusters: verified.clusters,
          candidate,
          skips: represented.skips,
          diagnostics: verified.diagnostics,
        });
        const encoded = JSON.stringify(result);
        if (Buffer.byteLength(encoded) > settings.max_response_bytes) return refuse(operation, "RESPONSE_TOO_LARGE", 500);
        emitClusterEvent(operation, {
          phase: "completed", articles: count, skips: result.skips.length,
          elapsed_ms: performance.now() - started,
          encode_elapsed_ms: result.diagnostics.encode_elapsed_ms,
          cluster_elapsed_ms: result.diagnostics.cluster_elapsed_ms,
          verify_elapsed_ms: result.diagnostics.verify_elapsed_ms,
          vector_cache_hits: result.diagnostics.vector_cache_hits,
        });
        return new Response(encoded, { headers: headers(operation, { "Content-Type": "application/json" }) });
      }

      const scored = await runClusterWork({
        ...work, represented, recipe, identity, settings, expiresAt: performance.timeOrigin + deadline,
      }, signal);
      if ("error" in scored) {
        if (scored.error === "request") return refuse(operation, "INVALID_REQUEST", 422);
        if (scored.error === "internal") throw new Error("Cluster scorer failed");
        throw new ClusterDeadlineError("Cluster scorer timed out");
      }
      if (performance.now() >= deadline) throw new ClusterDeadlineError("Cluster scorer timed out");
      if (work.route === "draw") {
        const result = DrawStoryPairsResult.parse(scored.result);
        const encoded = JSON.stringify(result);
        if (Buffer.byteLength(encoded) > settings.max_response_bytes) return refuse(operation, "RESPONSE_TOO_LARGE", 500);
        emitClusterEvent(operation, {
          phase: "completed", articles: count, skips: result.skips.length,
          elapsed_ms: performance.now() - started,
          encode_elapsed_ms: represented.encodeElapsedMs ?? 0,
          vector_cache_hits: represented.vectorCacheHits ?? 0,
        });
        return new Response(encoded, { headers: headers(operation, { "Content-Type": "application/json" }) });
      }
      const result = ClusterStoriesResult.parse(scored.result);
      const encoded = JSON.stringify(result);
      if (Buffer.byteLength(encoded) > settings.max_response_bytes) return refuse(operation, "RESPONSE_TOO_LARGE", 500);
      emitClusterEvent(operation, {
        phase: "completed", articles: count, skips: result.skips.length,
        elapsed_ms: performance.now() - started,
        encode_elapsed_ms: result.diagnostics.encode_elapsed_ms,
        cluster_elapsed_ms: result.diagnostics.cluster_elapsed_ms,
        verify_elapsed_ms: result.diagnostics.verify_elapsed_ms,
        vector_cache_hits: result.diagnostics.vector_cache_hits,
      });
      return new Response(encoded, { headers: headers(operation, { "Content-Type": "application/json" }) });
    } catch (error) {
      if (gone.aborted) return left(operation);
      if (signal.aborted || error instanceof ClusterDeadlineError || error instanceof ClusterEncoderError) {
        failed = true;
        return refuse(operation, "ENCODER_FAILED", 503);
      }
      if (error instanceof ClusterInputError) return refuse(operation, "INVALID_REQUEST", 422);
      throw error;
    }
  }

  return {
    async fetch(request: Request) {
      const started = performance.now();
      const operation = clusterRequestContext(request);
      if (request.headers.has("origin")) return refuse(operation, "ORIGIN_FORBIDDEN", 403);
      if (!allowedHosts.has(request.headers.get("host") ?? "")) return refuse(operation, "HOST_FORBIDDEN", 403);
      const supplied = Buffer.from(request.headers.get(LEASE_HEADER) ?? "");
      if (supplied.length !== lease.length || !timingSafeEqual(lease, supplied)) {
        return refuse(operation, "LEASE_FORBIDDEN", 403);
      }
      const path = new URL(request.url).pathname;
      const method = methods.get(path);
      if (method === undefined) return refuse(operation, "NOT_FOUND", 404);
      if (request.method !== method && !(path === SCHEMA_PATH && request.method === "HEAD")) {
        return refuse(operation, "METHOD_NOT_ALLOWED", 405, { Allow: path === SCHEMA_PATH ? "GET, HEAD" : method });
      }
      if (path === SCHEMA_PATH) {
        return request.method === "HEAD" ? new Response(null, { headers: headers(operation) })
          : Response.json(schema, { headers: headers(operation) });
      }
      if (path === HEALTH_PATH) {
        if (!ready && !failed && !closing) {
          emitClusterEvent(context, { phase: "ready" }, true);
          ready = true;
        }
        return Response.json(Health.parse({
          version: CLUSTER_VERSION, status: failed || closing ? "failed" : "ready", pid: process.pid, recipe: identity,
        }), { headers: headers(operation) });
      }
      if (failed) return refuse(operation, "ENCODER_FAILED", 503);
      if (task !== undefined || closing) return refuse(operation, "BUSY", 503);
      task = execute(request, path, operation, started);
      try { return await task; }
      catch {
        emitClusterEvent(operation, { phase: "failed" });
        return new Response("Internal Server Error", { status: 500, headers: headers(operation) });
      } finally { task = undefined; }
    },
    async close() {
      closing = true;
      shutdown.abort(new Error("Cluster listener closed"));
      await task;
    },
  };
}
