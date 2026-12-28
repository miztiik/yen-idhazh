/** Do Top stories HTTP routes, strict Zod schemas, JSON Schema exports and CloudEvents diagnostics enforce every boundary? */
import { expect, test } from "bun:test";
import { z } from "zod";
import { createRootContext, readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import { DigestLeadReasonKindSchema } from "@idhazh/common-contracts/schemas/digest-day";
import { createTopStoriesApp } from "../src/create-top-stories-app";
import {
  readTopStoriesDiagnosticEvent,
  TopStoriesDiagnosticEventSchema,
} from "../src/create-top-stories-event";
import type { TopStoriesDiagnosticEvent } from "../src/create-top-stories-event";
import { GET_TOP_STORIES_HEALTH_PATH, SELECT_TOP_STORIES_PATH } from "../src/declare-api-paths";
import { TOP_STORIES_EVENT_SOURCE } from "../src/declare-event-source";
import {
  exportTopStoriesJsonSchemas,
  LeadReasonKindSchema,
  TOP_STORIES_ALGORITHM_VERSION,
  TOP_STORIES_CONTRACT_VERSION,
  TOP_STORIES_HEALTH_VERSION,
  SelectTopStoriesRequestSchema,
  SelectTopStoriesResponseSchema,
  TopStoriesHealthResponseSchema,
  TopStoriesPolicySchema,
  TopStoriesStatsSchema,
} from "../src/declare-selection-contracts";
import { loadTopStoriesConfig, TopStoriesServiceConfigSchema } from "../src/load-top-stories-config";

const committedConfig = await loadTopStoriesConfig();

const validPayload = {
  date: "2026-12-05",
  now: "2026-12-05T16:00:00Z",
  items: [
    {
      item_id: "story-1",
      section_id: "policy",
      title: "SECRET_HEADLINE_ALPHA major summit opens",
      summary_has_readable_text: true,
      source_id: "feed-1",
      source_name: "Paper One",
      published_at: "2026-12-05T14:00:00Z",
      time_source: "feed" as const,
      band: "high" as const,
      truncated: false,
      rank_score: 0.8,
      carried_by: 3,
      same_story_as: null,
    },
    {
      item_id: "story-2",
      section_id: "energy",
      title: "SECRET_HEADLINE_BETA grid capacity rises",
      summary_has_readable_text: true,
      source_id: "feed-2",
      source_name: "Paper Two",
      published_at: "2026-12-05T13:00:00Z",
      time_source: "feed" as const,
      band: "high" as const,
      truncated: false,
      rank_score: 0.7,
      carried_by: 2,
      same_story_as: null,
    },
    {
      item_id: "story-3",
      section_id: "markets",
      title: "SECRET_HEADLINE_GAMMA bond sale clears",
      summary_has_readable_text: true,
      source_id: "feed-3",
      source_name: "Paper Three",
      published_at: "2026-12-05T12:00:00Z",
      time_source: "feed" as const,
      band: "medium" as const,
      truncated: false,
      rank_score: 0.6,
      carried_by: 2,
      same_story_as: null,
    },
  ],
  story_clusters: [
    {
      anchor_item_id: "story-1",
      member_item_ids: ["story-1", "story-1-b", "story-1-c"],
      faithful_outlets_today: 4,
      total_outlets_today: 4,
      newsrooms_today: 4,
      story_newsrooms: 4,
      earlier_outlets_36h: 1,
      centroid_mean_cosine: 0.94,
      centroid_min_cosine: 0.89,
      unique_summary_count: 4,
      median_summary_words: 52,
    },
  ],
  watchlist: [],
  desk_names: { policy: "Policy", energy: "Energy", markets: "Markets" },
  policy: TopStoriesPolicySchema.parse({}),
};

test("declared protocol paths, event source and JSON Schema exports stay fixed and strict", () => {
  expect(SELECT_TOP_STORIES_PATH).toBe(`/api/${TOP_STORIES_CONTRACT_VERSION}/select-top-stories`);
  expect(GET_TOP_STORIES_HEALTH_PATH).toBe("/api/2026-12-05/get-top-stories-health");
  expect(TOP_STORIES_EVENT_SOURCE).toBe("/services/top-stories");
  // The digest day keeps its own copy of the reason kinds it stores.
  expect(DigestLeadReasonKindSchema.options).toEqual(LeadReasonKindSchema.options);

  const schemas = exportTopStoriesJsonSchemas();
  expect(schemas.select_top_stories_request.type).toBe("object");
  expect(schemas.select_top_stories_response.type).toBe("object");
  expect(schemas.top_stories_health_response.type).toBe("object");
  expect(z.toJSONSchema(TopStoriesServiceConfigSchema).type).toBe("object");
  const diagnosticSchema = z.toJSONSchema(TopStoriesDiagnosticEventSchema);
  expect((diagnosticSchema.oneOf ?? diagnosticSchema.anyOf)?.length).toBe(2);

  expect(SelectTopStoriesRequestSchema.safeParse({ ...validPayload, unexpected: true }).success).toBe(false);
  expect(TopStoriesPolicySchema.safeParse({ leading_stories: 3, leading_min: 4 }).success).toBe(false);
  expect(SelectTopStoriesRequestSchema.safeParse({
    ...validPayload,
    story_clusters: [{ ...validPayload.story_clusters[0]!, faithful_outlets_today: 5, total_outlets_today: 4 }],
  }).success).toBe(false);
  expect(SelectTopStoriesRequestSchema.safeParse({
    ...validPayload,
    items: [validPayload.items[0]!, validPayload.items[0]!],
  }).success).toBe(false);

  const validStats = {
    items_in: 5,
    eligible_items: 4,
    candidate_count: 3,
    selected_count: 2,
    real_reason_count: 2,
    from_yesterday_count: 1,
    yesterday_overflow_count: 0,
    under_leading_min: false,
    eligible_multi_outlet_clusters: 2,
    selected_multi_outlet_clusters: 1,
    omitted_band_low: 1,
    omitted_truncated: 0,
    omitted_clock_not_feed: 0,
    omitted_folded_into_cluster: 0,
    omitted_degenerate_text: 0,
    omitted_boilerplate_cluster: 0,
    omitted_no_reason: 1,
    omitted_desk_full: 1,
    omitted_source_cap: 0,
    omitted_cluster_cap: 0,
    omitted_subject_cap: 0,
    omitted_block_full: 0,
    cutoff_score: 0.7,
    best_uncapped_omitted_score: null,
    capped_above_cutoff_count: 1,
    best_capped_score: 0.9,
  };
  expect(TopStoriesStatsSchema.safeParse(validStats).success).toBe(true);
  for (const invalid of [
    { items_in: 6 },
    { eligible_items: 5 },
    { selected_multi_outlet_clusters: 3 },
    { yesterday_overflow_count: 2 },
    { real_reason_count: 3 },
    { omitted_desk_full: 0 },
    { capped_above_cutoff_count: 0, best_capped_score: 0.9 },
    { capped_above_cutoff_count: 1, best_capped_score: 0.7 },
    { selected_count: 0, under_leading_min: true, cutoff_score: 0.5, real_reason_count: 0, from_yesterday_count: 0, selected_multi_outlet_clusters: 0, capped_above_cutoff_count: 0, best_capped_score: null },
  ]) {
    expect(TopStoriesStatsSchema.safeParse({ ...validStats, ...invalid }).success).toBe(false);
  }
});

test("POST selection propagates W3C trace context, returns validated leads and emits body-free CloudEvents", async () => {
  const events: TopStoriesDiagnosticEvent[] = [];
  const app = createTopStoriesApp({
    config: committedConfig,
    diagnostics: { writeEvent: event => events.push(event) },
  });
  const parent = createRootContext({ traceState: "caller=assemble" });

  const response = await app.fetch(new Request(`http://127.0.0.1${SELECT_TOP_STORIES_PATH}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...writeTraceContext(parent) },
    body: JSON.stringify(validPayload),
  }));

  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  const responseContext = readTraceContext({
    traceparent: response.headers.get("traceparent") ?? undefined,
    tracestate: response.headers.get("tracestate") ?? undefined,
  });
  expect(responseContext).toMatchObject({ traceId: parent.traceId, traceState: parent.traceState });
  expect(responseContext?.spanId).not.toBe(parent.spanId);

  const body = SelectTopStoriesResponseSchema.parse(await response.json());
  expect(body.leads.map(lead => lead.item_id)).toEqual(["story-1", "story-2", "story-3"]);
  expect(body.leads[0]!.reason).toBe("Four of our sources covered this story today.");

  expect(events).toHaveLength(1);
  const event = readTopStoriesDiagnosticEvent(JSON.parse(JSON.stringify(events[0])));
  expect(event.type).toBe("top_stories_selection_completed");
  expect(event.source).toBe(TOP_STORIES_EVENT_SOURCE);
  expect(response.headers.get("traceparent")).toBe(event.traceparent);
  if (event.type !== "top_stories_selection_completed") throw new Error("Expected completion event");
  expect(event.data).toMatchObject({
    date: "2026-12-05",
    item_count: 3,
    cluster_count: 1,
    candidate_count: 3,
    selected_count: 3,
    real_reason_count: 3,
    from_yesterday_count: 0,
    eligible_multi_outlet_clusters: 1,
    selected_multi_outlet_clusters: 1,
    capped_above_cutoff_count: 0,
    under_leading_min: false,
  });
  expect(JSON.stringify(event)).not.toContain("SECRET_HEADLINE");
});

test("unsectioned leads need a real reason and do not share a section cap", async () => {
  const app = createTopStoriesApp({ config: committedConfig });
  const [clustered, carried, filed] = validPayload.items;
  const noSignal = {
    ...filed!, item_id: "unsectioned-without-signal", source_id: "another-feed",
    title: "Footpath reopens", section_id: null, carried_by: null,
  };
  const payload = {
    ...validPayload,
    items: [{ ...clustered!, section_id: null }, { ...carried!, section_id: null }, filed!, noSignal],
    policy: { ...validPayload.policy, leading_per_desk: 1 },
  };
  const response = await app.fetch(new Request(`http://127.0.0.1${SELECT_TOP_STORIES_PATH}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }));
  expect(response.status).toBe(200);
  const result = SelectTopStoriesResponseSchema.parse(await response.json());
  expect(result.leads.filter(lead => lead.section_id === null).map(lead => ({
    item: lead.item_id, reason: lead.reason_kind,
  }))).toEqual([
    { item: clustered!.item_id, reason: "multi-outlet-cluster" },
    { item: carried!.item_id, reason: "carried-by" },
  ]);
  expect(result.omitted.map(lead => lead.item_id)).toEqual([noSignal.item_id]);
  expect(result.stats.omitted_no_reason).toBe(result.omitted.length);
});

test("health route reports configured limits without emitting work events and routes enforce exact method/path rules", async () => {
  const events: TopStoriesDiagnosticEvent[] = [];
  const app = createTopStoriesApp({
    config: committedConfig,
    diagnostics: { writeEvent: event => events.push(event) },
  });

  const health = await app.fetch(new Request(`http://127.0.0.1${GET_TOP_STORIES_HEALTH_PATH}`, { method: "GET" }));
  expect(health.status).toBe(200);
  expect(health.headers.get("Cache-Control")).toBe("no-store");
  expect(TopStoriesHealthResponseSchema.parse(await health.json())).toEqual({
    version: TOP_STORIES_HEALTH_VERSION,
    status: "ok",
    algorithm: "centroid-cluster-and-watchlist",
    algorithm_version: TOP_STORIES_ALGORITHM_VERSION,
    limits: {
      max_request_bytes: committedConfig.max_request_bytes,
      max_items: committedConfig.max_items,
      max_clusters: committedConfig.max_clusters,
      body_read_timeout_ms: committedConfig.body_read_timeout_ms,
    },
  });
  expect(events).toEqual([]);

  const wrongSelectMethod = await app.fetch(new Request(`http://127.0.0.1${SELECT_TOP_STORIES_PATH}`, { method: "GET" }));
  expect(wrongSelectMethod.status).toBe(405);
  expect(wrongSelectMethod.headers.get("Allow")).toBe("POST");

  const wrongHealthMethod = await app.fetch(new Request(`http://127.0.0.1${GET_TOP_STORIES_HEALTH_PATH}`, { method: "POST" }));
  expect(wrongHealthMethod.status).toBe(405);
  expect(wrongHealthMethod.headers.get("Allow")).toBe("GET");

  for (const path of [
    `${SELECT_TOP_STORIES_PATH}/`,
    `${GET_TOP_STORIES_HEALTH_PATH}/`,
    "/health",
    "/api/2026-11-05/select-top-stories",
  ]) {
    const missing = await app.fetch(new Request(`http://127.0.0.1${path}`, { method: "GET" }));
    expect(missing.status, path).toBe(404);
    expect(missing.headers.get("Location")).toBeNull();
  }
  expect(events).toEqual([]);
});

test("invalid payloads, item limits and oversized bodies fail safely with 400/413 and leak zero untrusted text", async () => {
  const events: TopStoriesDiagnosticEvent[] = [];
  const smallConfig = TopStoriesServiceConfigSchema.parse({
    ...committedConfig,
    max_request_bytes: 256,
    max_items: 2,
    max_clusters: 1,
  });
  const app = createTopStoriesApp({
    config: smallConfig,
    diagnostics: { writeEvent: event => events.push(event) },
  });

  const oversized = await app.fetch(new Request(`http://127.0.0.1${SELECT_TOP_STORIES_PATH}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(validPayload),
  }));
  expect(oversized.status).toBe(413);
  expect(await oversized.json()).toMatchObject({ code: "TOP_STORIES_BODY_TOO_LARGE" });

  const malformed = await app.fetch(new Request(`http://127.0.0.1${SELECT_TOP_STORIES_PATH}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{SECRET_HEADLINE_BROKEN_JSON",
  }));
  expect(malformed.status).toBe(400);
  const malformedText = await malformed.text();
  expect(malformedText).toContain("TOP_STORIES_INVALID_REQUEST");
  expect(malformedText).not.toContain("SECRET_HEADLINE_BROKEN_JSON");

  const browserOrigin = await app.fetch(new Request(`http://127.0.0.1${SELECT_TOP_STORIES_PATH}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://example.invalid" },
    body: "{}",
  }));
  expect(browserOrigin.status).toBe(400);

  const schemaInvalid = await app.fetch(new Request(`http://127.0.0.1${SELECT_TOP_STORIES_PATH}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ date: "SECRET_INVALID_DATE" }),
  }));
  expect(schemaInvalid.status).toBe(400);
  const schemaInvalidText = await schemaInvalid.text();
  expect(schemaInvalidText).not.toContain("SECRET_INVALID_DATE");

  const limitApp = createTopStoriesApp({
    config: TopStoriesServiceConfigSchema.parse({
      ...committedConfig,
      max_items: 2,
      logging: { level: "ERROR", max_event_bytes: 8192 },
    }),
    diagnostics: { writeEvent: event => events.push(event) },
  });
  const limitExceeded = await limitApp.fetch(new Request(`http://127.0.0.1${SELECT_TOP_STORIES_PATH}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(validPayload),
  }));
  expect(limitExceeded.status).toBe(400);
  expect(await limitExceeded.json()).toMatchObject({ code: "TOP_STORIES_LIMIT_EXCEEDED" });

  // ERROR log level suppresses INFO completion events while still emitting ERROR failures.
  const quietOk = await limitApp.fetch(new Request(`http://127.0.0.1${SELECT_TOP_STORIES_PATH}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...validPayload, items: validPayload.items.slice(0, 2), story_clusters: [] }),
  }));
  expect(quietOk.status).toBe(200);
  expect(events.every(event => event.type === "top_stories_selection_failed")).toBe(true);
  expect(events.map(event => event.type === "top_stories_selection_failed" ? event.data.code : "")).toEqual([
    "TOP_STORIES_BODY_TOO_LARGE",
    "TOP_STORIES_INVALID_REQUEST",
    "TOP_STORIES_INVALID_REQUEST",
    "TOP_STORIES_INVALID_REQUEST",
    "TOP_STORIES_LIMIT_EXCEEDED",
  ]);
  expect(JSON.stringify(events)).not.toContain("SECRET_");
});
