import { deriveUrlKey } from "@idhazh/common-contracts";
import { expect, test } from "bun:test";
import { join } from "node:path";
import type { z } from "zod";
import { ClusterInputError } from "../src/cluster-errors";
import { hoursToMicros, instantMicros, UtcCutoff, UtcInstant } from "../src/cluster-utc";
import { Cluster, ClusterStoriesRequest, ClusterStoriesResult, DEFAULT_CLUSTER_DIAGNOSTICS, Recipe, Settings } from "../src/declare-cluster-contracts";
import { CandidateClusterIds, ResolveClusterIdsRequest, type ActiveCluster } from "../src/declare-cluster-identity";
import { CLUSTER_VERSION, HEALTH_PATH, SCHEMA_PATH } from "../src/declare-cluster-paths";
import { describeClusterRoutes } from "../src/describe-cluster-routes";
import { proposeClusterState } from "../src/propose-cluster-state";
import { resolveClusterIds } from "../src/resolve-cluster-ids";
import { identifyClusterScore, loadClusterRecipe, loadClusterSettings, SETTINGS_FILE } from "../src/load-cluster-settings";

const ROOT = join(import.meta.dir, "../../..");

test("the score identity moves only with what changes a score", async () => {
  const recipe = await loadClusterRecipe(ROOT, await loadClusterSettings(join(ROOT, SETTINGS_FILE)));
  const preset = await Bun.file(join(ROOT, recipe.encoder_preset_file)).json();
  const score = identifyClusterScore(recipe, preset);
  expect(identifyClusterScore(
    { ...recipe, changelog: [], draw: { ...recipe.draw, pair_budget: 1 }, policy: { ...recipe.policy, floor_min: 0.99 } },
    { ...preset, version: "2099-01-01", threads: 1, runtime_versions: {} },
  )).toBe(score);
  expect(identifyClusterScore({ ...recipe, policy: { ...recipe.policy, cosine_weight: 0.5 } }, preset)).not.toBe(score);
  expect(identifyClusterScore({ ...recipe, window_hours: 12 }, preset)).not.toBe(score);
  expect(identifyClusterScore(recipe, { ...preset, prefix: "other: " })).not.toBe(score);
});

const CUTOFF = "2026-12-06T23:00:00.123456Z";
const EXPIRY = "2026-12-08T11:00:00.123456Z";
const INACTIVITY_HOURS = 36;
const [A, B, C, D] = [1, 2, 3, 4].map(n => `00000000-0000-0000-0000-00000000000${n}`) as
  [string, string, string, string];

function evidence(overrides: Partial<z.input<typeof ResolveClusterIdsRequest>> = {}) {
  return ResolveClusterIdsRequest.parse({
    accepted_base: "accepted-base",
    source_delivery: "source-delivery",
    cutoff: CUTOFF,
    admitted_fresh_keys: [],
    accepted: { cutoff: CUTOFF, clusters: [] },
    ...overrides,
  });
}

test("normalizes aware ISO clocks without losing microseconds or early years", () => {
  expect(UtcInstant.parse("0001-01-01T01:00:00.000001234+01:00")).toBe("0001-01-01T00:00:00.000001Z");
  expect(instantMicros("1970-01-01T01:59:59.999999+02:00")).toBe(-1n);
  expect(UtcCutoff.parse("2026-12-06T23:00-0000")).toBe("2026-12-06T23:00:00Z");
  expect(UtcCutoff.safeParse("2026-12-07T04:30+05:30").success).toBe(false);
  expect(UtcInstant.safeParse("2026-02-29T23:00:00Z").success).toBe(false);
  expect(UtcInstant.safeParse("2026-12-06T23:00:00").success).toBe(false);
  expect(UtcInstant.safeParse("9999-12-31T23:59:00-00:01").success).toBe(false);
});

test("normalizes Python's strict JSON epoch strings, but rejects raw numbers and invalid numeric spellings", () => {
  const accepted = [
    ["591714000", "1988-10-01T13:00:00Z"],
    ["-20000000001", "1969-05-14T12:26:39.999000Z"],
    ["-62135596800000", "0001-01-01T00:00:00Z"],
    ["+.1e4", "1970-01-01T00:16:40Z"],
    ["0.0000005", "1970-01-01T00:00:00.000001Z"],
    ["253402300799999.999", "1978-01-11T21:31:40.800000Z"],
    ["18446744073709551616", "1970-01-01T00:00:00Z"],
  ] as const;
  for (const [raw, iso] of accepted) {
    expect(UtcInstant.parse(raw)).toBe(iso);
    expect(UtcCutoff.parse(raw)).toBe(iso);
    expect(instantMicros(raw)).toBe(instantMicros(iso));
  }
  for (const raw of [0, "1e3", " 1", "1\n", "1.0e9999", "9223372036854775808", "-62135596800001"]) {
    expect(UtcInstant.safeParse(raw).success).toBe(false);
    expect(UtcCutoff.safeParse(raw).success).toBe(false);
  }
  const request = ClusterStoriesRequest.parse({
    date: "2026-12-06", cutoff: "1796598000.123456", articles: [],
    uuid: { ...evidence(), cutoff: "2026-12-07T04:30:00.123456+05:30" },
  });
  expect(request.cutoff).toBe(CUTOFF);
  expect(request.uuid.cutoff).toBe(CUTOFF);
});

test("matches Python UUIDv5 naming, scalar ordering and the whole candidate wire shape", () => {
  const bmp = "\ue000";
  const astral = "\u{10000}";
  const accepted_base = "base-\x7f-\ufeff-\u6d4b";
  const source_delivery = "delivery-\u{1f4dd}-\\-\"";
  const request = evidence({
    accepted_base, source_delivery, cutoff: "2026-12-07T04:30:00.123456+05:30",
    admitted_fresh_keys: [astral, bmp],
  });
  const candidate = resolveClusterIds(request, [{ canonical_keys: [astral, bmp] }], INACTIVITY_HOURS);

  // Python reducer output for these same wire inputs.
  const id = "db7b87da-18b1-5bd2-bb1d-9be0047603a3";
  const version = "2026-12-06";
  const keys = [bmp, astral];
  expect(JSON.stringify(candidate)).toBe(JSON.stringify({
    version, accepted_base, source_delivery, cutoff: CUTOFF, admitted_fresh_keys: keys,
    groups: [{ canonical_keys: keys, cluster_id: id }],
    active: {
      version, cutoff: CUTOFF, clusters: [{
        cluster_id: id,
        keys: keys.map(canonical_key => ({ canonical_key, first_accepted_at: CUTOFF })),
        last_report_at: CUTOFF,
        expires_at: EXPIRY,
      }],
    },
    lifecycle: [{
      cluster_id: id, state: "active", changed_at: CUTOFF,
      last_report_at: CUTOFF, expires_at: EXPIRY, survivor_id: null,
    }],
  }));
  expect(resolveClusterIds({ ...request, admitted_fresh_keys: keys }, [{ canonical_keys: keys }], INACTIVITY_HOURS))
    .toEqual(candidate);
  const wrongClock = structuredClone(candidate);
  wrongClock.active.clusters[0]!.keys[0]!.first_accepted_at = "2026-12-06T23:00:00.123455Z";
  expect(CandidateClusterIds.safeParse(wrongClock).success).toBe(false);
  expect(ResolveClusterIdsRequest.safeParse({ ...request, groups: candidate.groups }).success).toBe(false);
});

function activeCluster(id: string, keys: [string, string][], last: string, expiry: string): ActiveCluster {
  return {
    cluster_id: id,
    keys: keys.map(([canonical_key, first_accepted_at]) => ({ canonical_key, first_accepted_at })),
    last_report_at: last,
    expires_at: expiry,
  };
}

test("settles one heir per UUID, keeps inherited clocks, and expires at equality on replay", () => {
  const early = "2026-12-06T23:00:00.123455Z";
  const earlyExpiry = "2026-12-08T11:00:00.123455Z";
  const cutoff = "2026-12-07T00:00:00.123456Z";
  const expiredAt = "2026-12-05T12:00:00.123456Z";
  const clusters = [
    activeCluster(A, [["a", early], ["b", early], ["live-split", early], ["stale-split", expiredAt]], early, earlyExpiry),
    activeCluster(B, [["c", early], ["d", CUTOFF], ["hidden", early]], CUTOFF, EXPIRY),
    activeCluster(C, [["e", early], ["f", early]], early, earlyExpiry),
    activeCluster(D, [["old", expiredAt]], expiredAt, cutoff),
  ];
  const groups = [["d", "e", "f"], ["old"], ["new"], ["a", "b", "c"], ["stale-split"], ["live-split"]]
    .map(canonical_keys => ({ canonical_keys }));
  const accepted = { cutoff: CUTOFF, clusters: [...clusters].reverse() };
  const result = resolveClusterIds(evidence({ accepted, cutoff, admitted_fresh_keys: ["new"] }), groups, INACTIVITY_HOURS);
  expect(result.groups[0]?.cluster_id).toBe(A);
  expect(result.groups[1]?.cluster_id).toBe(C);
  expect(result.groups.find(group => group.canonical_keys[0] === "old")?.cluster_id).toBeNull();
  expect(result.groups.find(group => group.canonical_keys[0] === "stale-split")?.cluster_id).toBeNull();
  const liveSplit = result.groups.find(group => group.canonical_keys[0] === "live-split")?.cluster_id;
  expect(result.active.clusters.find(cluster => cluster.cluster_id === liveSplit)).toMatchObject({
    keys: [{ canonical_key: "live-split", first_accepted_at: early }],
    last_report_at: early, expires_at: earlyExpiry,
  });
  expect(result.active.clusters[0]).toEqual(activeCluster(
    A, [["a", early], ["b", early], ["c", early]], CUTOFF, EXPIRY,
  ));
  expect(result.lifecycle.find(change => change.cluster_id === B)).toEqual({
    cluster_id: B, state: "merged", survivor_id: A,
    changed_at: cutoff, last_report_at: CUTOFF, expires_at: EXPIRY,
  });
  const replay = resolveClusterIds(evidence({ accepted, cutoff }), groups, INACTIVITY_HOURS);
  expect(replay.groups.find(group => group.canonical_keys[0] === "new")?.cluster_id).toBeNull();
  expect(replay.active.clusters).toEqual(clusters.slice(0, 3));
  expect(replay.lifecycle).toEqual([{
    cluster_id: D, state: "expired", survivor_id: null,
    changed_at: cutoff, last_report_at: expiredAt, expires_at: cutoff,
  }]);
});

function keysOf(candidate: CandidateClusterIds, id: string) {
  return candidate.active.clusters.find(cluster => cluster.cluster_id === id)?.keys.map(key => key.canonical_key);
}

test("an absorbed cluster's out-of-window members leave instead of chaining onto the survivor", () => {
  const accepted = "2026-12-06T12:00:00Z";
  const expiry = "2026-12-08T00:00:00Z";
  const chain = Array.from({ length: 36 }, (_, index) => `chain-${String(index).padStart(2, "0")}`);
  const request = evidence({
    admitted_fresh_keys: ["new"],
    accepted: {
      cutoff: CUTOFF,
      clusters: [
        activeCluster(A, chain.map(key => [key, accepted]), accepted, expiry),
        activeCluster(B, [["b", accepted], ["c", accepted]], accepted, expiry),
      ],
    },
  });
  const groups = [["b", "c", "chain-00"], ["new"]].map(canonical_keys => ({ canonical_keys }));
  const result = resolveClusterIds(request, groups, INACTIVITY_HOURS);
  expect(keysOf(result, B)).toEqual(["b", "c", "chain-00"]);
  expect(keysOf(result, A)).toBeUndefined();
  expect(result.lifecycle.find(change => change.cluster_id === A))
    .toMatchObject({ state: "merged", survivor_id: B });
});

test("a cluster carries an out-of-window member only while it was accepted within inactivity", () => {
  const recent = "2026-12-06T12:00:00Z";
  const expiry = "2026-12-08T00:00:00Z";
  const threeDaysOld = "2026-12-03T23:00:00.123456Z";
  const atLimit = "2026-12-05T11:00:00.123456Z";
  const inside = "2026-12-05T11:00:00.123457Z";
  const request = evidence({
    admitted_fresh_keys: ["new"],
    accepted: {
      cutoff: CUTOFF,
      clusters: [
        activeCluster(A, [["heir", recent], ["old", threeDaysOld], ["edge", atLimit], ["kept", inside]], recent, expiry),
        activeCluster(B, [["quiet", recent], ["quiet-old", threeDaysOld]], recent, expiry),
        // A merged clock can keep a cluster live after its last member aged out.
        activeCluster(C, [["aged", threeDaysOld]], recent, expiry),
      ],
    },
  });
  const result = resolveClusterIds(request, [{ canonical_keys: ["heir", "new"] }], INACTIVITY_HOURS);
  expect(keysOf(result, A)).toEqual(["heir", "kept", "new"]);
  expect(keysOf(result, B)).toEqual(["quiet"]);
  expect(keysOf(result, C)).toEqual(["aged"]);
});

test("does not merge an accepted UUID that still has an heir in another group", () => {
  const request = evidence({
    admitted_fresh_keys: ["new"],
    accepted: {
      cutoff: CUTOFF,
      clusters: [
        activeCluster(A, [["a", CUTOFF], ["b", CUTOFF], ["x", CUTOFF]], CUTOFF, EXPIRY),
        activeCluster(B, [["c", CUTOFF], ["d", CUTOFF]], CUTOFF, EXPIRY),
      ],
    },
  });
  const groups = [["a", "c", "d"], ["b", "x", "new"]].map(canonical_keys => ({ canonical_keys }));
  const result = resolveClusterIds(request, groups, INACTIVITY_HOURS);
  expect(result.groups.map(group => group.cluster_id)).toEqual([B, A]);
  expect(result.lifecycle).not.toContainEqual(expect.objectContaining({ state: "merged" }));
});

test("refuses missing evidence and rounds configured inactivity like timedelta", () => {
  const request = evidence({ admitted_fresh_keys: ["new"] });
  expect(() => resolveClusterIds(
    request, [{ canonical_keys: ["new", "unaccepted"] }], INACTIVITY_HOURS,
  )).toThrow(ClusterInputError);
  const group = [{ canonical_keys: ["new"] }];
  const microsPerHour = 3_600_000_000;
  expect(hoursToMicros(0)).toBe(0n);
  expect(hoursToMicros(-2.5 / microsPerHour)).toBe(-2n);
  expect(hoursToMicros(23_999_999_999.999996)).toBe(86_399_999_999_999_986_267n);
  expect(() => hoursToMicros(-23_999_999_976.1)).toThrow(RangeError);
  expect(() => resolveClusterIds(request, group, 0.5 / microsPerHour)).toThrow(ClusterInputError);
  expect(resolveClusterIds(request, group, 1.5 / microsPerHour).active.clusters[0]?.expires_at)
    .toBe("2026-12-06T23:00:00.123458Z");
});

test("assigns a repeated canonical URL to the earliest full placement without admitting unknowns", () => {
  const repeated = "https://example.org/repeated#part";
  const fresh = "https://example.org/fresh";
  const keys = [deriveUrlKey(fresh), deriveUrlKey(repeated)].sort();
  const articles = [
    ["news-01", "2026-12-06", repeated],
    ["news-02", "2026-12-05", repeated],
    ["news-03", "2026-12-06", fresh],
    ["news-04", "2026-12-05", "https://example.org/retained"],
  ].map(([item_id, day, source_url], index) => ({
    day,
    article: {
      item_id, source_url, vertical: "news", source_id: "example", source_name: "Example",
      title: "Headline", summary: "Summary", published_at: null, time_source: null,
      band: "high", truncated: false, rank_score: null, introduced_by_run: index + 1,
    },
  }));
  const request = ClusterStoriesRequest.parse({
    date: "2026-12-06", cutoff: CUTOFF, articles,
    uuid: evidence({ admitted_fresh_keys: keys }),
  });
  const groups = [["news-01"], ["news-03", "news-02", "news-04"]].map(full_member_item_ids => Cluster.parse({
    anchor_item_id: full_member_item_ids[0], member_item_ids: full_member_item_ids.slice(0, 1),
    full_member_item_ids, faithful_outlets_today: 1, total_outlets_today: 1, earlier_outlets_36h: 0,
    centroid_mean_cosine: null, centroid_min_cosine: null, unique_summary_count: 1, median_summary_words: 1,
  }));
  const recipeStamp = { version: "2026-12-11", changelog: [{ version: "2026-12-11", change: "Fixture config." }] };
  const settingsStamp = { version: "2026-12-11", changelog: [{ version: "2026-12-11", change: "Fixture config." }] };
  const recipe = Recipe.parse({
    ...recipeStamp, representation: "headline-summary", vector_format: "float",
    encoder_preset_file: "config/text-encoder/presets/default.json", policy: {},
    group_identical_titles: true, window_hours: 48, inactivity_hours: INACTIVITY_HOURS,
    time_weight: 0, histogram_bins: 10,
    draw: {
      pair_budget: 5, slice_width: 0.1, thin_band_half_width: 0.1, coarse_slice_width: 0.2,
      bucket_weights: { fully_dissimilar: 1, lower_thin: 1, middle_coarse: 1, upper_thin: 1, fully_similar: 1 },
      thresholds_lookback_days: 1,
    },
  });
  const settings = Settings.parse({
    ...settingsStamp, recipe_file: "config/cluster-stories/presets/default.json", max_articles: 4, max_pairs: 6,
    max_article_chars: 100, max_work_texts: 8, max_response_bytes: 10000,
    max_active_keys: 2, max_lifecycle_entries: 1, max_vector_cache_entries: 0, lease_bytes: 16,
    startup_timeout_ms: 100, force_shutdown_timeout_ms: 100, request_timeout_ms: 100, probe_interval_ms: 10,
    host: {
      title: "Cluster test", schema_version: CLUSTER_VERSION, health_path: HEALTH_PATH, schema_path: SCHEMA_PATH,
      listener: { host: "127.0.0.1", port: 1234, max_body_bytes: 10000, body_read_timeout_ms: 100 },
      shutdown_timeout_ms: 100, propagate_trace_context: true,
    },
  });
  const candidate = proposeClusterState(request, groups, recipe, settings);
  expect(candidate.groups.map(group => group.canonical_keys)).toEqual([keys]);
  const wireWithoutDiagnostics = ClusterStoriesResult.parse({
    version: CLUSTER_VERSION,
    recipe: {
      recipe_sha256: "a".repeat(64),
      score_sha256: "d".repeat(64),
      encoder: {
        model_id: "owner/model", revision: "b".repeat(40), preset_sha256: "c".repeat(64),
        runtime: "transformers-js-onnx-fp32", dimensions: 768, max_tokens: 2048,
      },
    },
    clusters: groups,
    candidate,
    skips: [],
  });
  expect(wireWithoutDiagnostics.diagnostics).toEqual(DEFAULT_CLUSTER_DIAGNOSTICS);
  const openapi = describeClusterRoutes(settings);
  expect(openapi.components.schemas.ClusterStoriesResult).toHaveProperty("properties.diagnostics");
  expect(() => proposeClusterState(request, groups, recipe, { ...settings, max_active_keys: 1 }))
    .toThrow(ClusterInputError);
});
