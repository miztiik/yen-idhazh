/** Do declared listeners and saved identities stay isolated without inventing old observations? */
import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { ApiReadySchema } from "../src/api-startup";
import type { ApiReady } from "../src/api-startup";
import { createApiApp, serveApiApp } from "../src/create-api-app";
import {
  apiOrigin, HonoServerConfigSchema, HONO_SETTINGS_VERSION, loadHonoSettings, selectHonoSettings,
} from "../src/load-settings";
import { ApiGroupSchema, createServerEvidenceSchema, serverLogFilename } from "../src/server-evidence";
import type { CurrentServerEvidence } from "../src/server-evidence";

const configuration = {
  version: HONO_SETTINGS_VERSION,
  listeners: {
    planning: { hostname: "127.0.0.1", port: 8787 },
    machine: { hostname: "127.0.0.1", port: 8788 },
    delivery: { hostname: "127.0.0.1", port: 8789 },
    "top-stories": { hostname: "127.0.0.1", port: 8790 },
    "digest-publisher": { hostname: "127.0.0.1", port: 8799 },
    guardrails: { hostname: "127.0.0.1", port: 8791 },
    corpus: { hostname: "127.0.0.1", port: 8792 },
    "similarity-judge": { hostname: "127.0.0.1", port: 8793 },
    "text-encoder": { hostname: "127.0.0.1", port: 8796,
      supervision: { readiness_timeout_ms: 180000, shutdown_timeout_ms: 10000, forced_exit_timeout_ms: 10000 } },
    "faithfulness-scorer": { hostname: "127.0.0.1", port: 8797 },
    "search-encoder": { hostname: "127.0.0.1", port: 8798 },
    gardener: { hostname: "127.0.0.1", port: 8800 },
    "llama-serving": { hostname: "127.0.0.1", port: 8801,
      supervision: { readiness_timeout_ms: 600000, shutdown_timeout_ms: 15000, forced_exit_timeout_ms: 5000 } },
    "pages-publication": { hostname: "127.0.0.1", port: 8802 },
    "live-telemetry": { hostname: "127.0.0.1", port: 8803 },
    "track-topics": { hostname: "127.0.0.1", port: 8804 },
  },
  idle_timeout_seconds: 30,
  supervision: { readiness_timeout_ms: 30000, shutdown_timeout_ms: 10000, forced_exit_timeout_ms: 5000 },
} as const;

test("changing one configured listener changes only that server's selected address", () => {
  const changed = structuredClone(configuration);
  const listeners = { ...changed.listeners, machine: { ...changed.listeners.machine, port: 18000 } };
  expect(selectHonoSettings({ ...changed, listeners }, "machine").port).toBe(18000);
  expect(selectHonoSettings(changed, "planning")).toEqual(selectHonoSettings(configuration, "planning"));
  expect(selectHonoSettings(changed, "delivery")).toEqual(selectHonoSettings(configuration, "delivery"));
  expect(selectHonoSettings(changed, "top-stories")).toEqual(selectHonoSettings(configuration, "top-stories"));
  expect(selectHonoSettings(changed, "guardrails")).toEqual(selectHonoSettings(configuration, "guardrails"));
  expect(selectHonoSettings({
    ...changed, listeners: { ...listeners, corpus: { ...listeners.corpus, port: 18001 } },
  }, "corpus").port).toBe(18001);
});

test("collisions and incomplete listener maps fail before process startup", () => {
  const collided = { ...configuration, listeners: {
    ...configuration.listeners, machine: configuration.listeners.planning,
  } };
  const invalid = HonoServerConfigSchema.safeParse(collided);
  expect(invalid.success).toBe(false);
  if (invalid.success) throw new Error("A shared listener cannot identify independent API servers");
  expect(invalid.error.issues.map(issue => issue.path)).toContainEqual(["listeners", "machine", "port"]);
  expect(HonoServerConfigSchema.safeParse({
    ...configuration, listeners: {
      ...configuration.listeners, "digest-publisher": configuration.listeners["top-stories"],
    },
  }).success).toBe(false);
  const { machine, ...missing } = configuration.listeners;
  expect(HonoServerConfigSchema.safeParse({ ...configuration, listeners: missing }).success).toBe(false);
  expect(HonoServerConfigSchema.safeParse({
    ...configuration, listeners: { ...configuration.listeners, unregistered: machine },
  }).success).toBe(false);
  expect(HonoServerConfigSchema.safeParse({
    hostname: machine.hostname, port: machine.port,
    idle_timeout_seconds: configuration.idle_timeout_seconds, supervision: configuration.supervision,
  }).success).toBe(false);
});

test("every older map still serves its own groups and cannot name a group added later", () => {
  const { "track-topics": trackTopics, ...liveListeners } = configuration.listeners;
  const { "live-telemetry": live, ...pagesListeners } = liveListeners;
  const { "pages-publication": pages, ...llamaListeners } = pagesListeners;
  const { "llama-serving": llama, ...gardenerListeners } = llamaListeners;
  const { gardener, ...publisherListeners } = gardenerListeners;
  const { "similarity-judge": similarity, "text-encoder": encoder,
    "faithfulness-scorer": scorer, "search-encoder": search,
    "top-stories": topStories, "digest-publisher": publisher, ...unchanged } = publisherListeners;
  const listeners = { ...unchanged, assembly: topStories };
  const previous = { ...configuration, version: "2026-12-06", listeners };
  const similarityMap = { ...configuration, version: "2026-12-07",
    listeners: { ...listeners, "similarity-judge": similarity } };
  for (const group of ["planning", "machine", "delivery", "guardrails", "corpus"] as const) {
    expect(selectHonoSettings(previous, group)).toEqual(selectHonoSettings(configuration, group));
  }
  expect(() => selectHonoSettings(previous, "similarity-judge")).toThrow("not configured");
  expect(() => selectHonoSettings(similarityMap, "text-encoder")).toThrow("not configured");
  const encoderMap = { ...configuration, version: "2026-12-08",
    listeners: { ...listeners, "similarity-judge": similarity, "text-encoder": encoder } };
  expect(() => selectHonoSettings(encoderMap, "faithfulness-scorer")).toThrow("not configured");
  const faithfulnessMap = { ...configuration, version: "2026-12-16",
    listeners: { ...encoderMap.listeners, "faithfulness-scorer": scorer } };
  const searchMap = { ...configuration, version: "2026-12-17",
    listeners: { ...faithfulnessMap.listeners, "search-encoder": search } };
  const publisherMap = { ...configuration, version: "2026-12-19", listeners: publisherListeners };
  const gardenerMap = { ...configuration, version: "2026-12-21", listeners: gardenerListeners };
  const llamaMap = { ...configuration, version: "2026-12-23", listeners: llamaListeners };
  const pagesMap = { ...configuration, version: "2026-12-23T13:00", listeners: pagesListeners };
  const liveMap = { ...configuration, version: "2026-12-23T15:30", listeners: liveListeners };
  for (const older of [previous, similarityMap, encoderMap, faithfulnessMap, searchMap]) {
    expect(HonoServerConfigSchema.safeParse(older).success, older.version).toBe(true);
    for (const group of ["top-stories", "digest-publisher"] as const) {
      expect(() => selectHonoSettings(older, group), older.version).toThrow("not configured");
      expect(HonoServerConfigSchema.safeParse({
        ...older, listeners: { ...older.listeners, [group]: group === "top-stories" ? topStories : publisher },
      }).success, older.version).toBe(false);
    }
    expect(() => selectHonoSettings(older, "assembly" as never), older.version).toThrow();
  }
  for (const older of [previous, similarityMap, encoderMap, faithfulnessMap]) {
    expect(() => selectHonoSettings(older, "search-encoder"), older.version).toThrow("not configured");
    expect(HonoServerConfigSchema.safeParse({
      ...older, listeners: { ...older.listeners, "search-encoder": search },
    }).success, older.version).toBe(false);
  }
  for (const older of [previous, similarityMap, encoderMap, faithfulnessMap, searchMap, publisherMap, gardenerMap, llamaMap, pagesMap, liveMap]) {
    expect(HonoServerConfigSchema.safeParse(older).success, older.version).toBe(true);
    for (const group of ApiGroupSchema.options) {
      const label = `${older.version} ${group}`;
      if (group in older.listeners) {
        expect(selectHonoSettings(older, group), label).toEqual(selectHonoSettings(configuration, group));
        continue;
      }
      expect(() => selectHonoSettings(older, group), label).toThrow("not configured");
      expect(HonoServerConfigSchema.safeParse({
        ...older, listeners: { ...older.listeners, [group]: { hostname: "127.0.0.1", port: 18999 } },
      }).success, label).toBe(false);
    }
  }
  expect(HonoServerConfigSchema.safeParse({
    ...publisherMap, listeners: { ...publisherMap.listeners, gardener },
  }).success).toBe(false);
  const { supervision, ...unsupervised } = encoder;
  for (const map of [configuration, gardenerMap, publisherMap, searchMap, faithfulnessMap, encoderMap]) {
    expect(HonoServerConfigSchema.safeParse({
      ...map, listeners: { ...map.listeners, "text-encoder": unsupervised },
    }).success, map.version).toBe(false);
  }
  expect(selectHonoSettings(faithfulnessMap, "faithfulness-scorer").port).toBe(scorer.port);
  expect(selectHonoSettings(configuration, "faithfulness-scorer").port).toBe(scorer.port);
  expect(selectHonoSettings(configuration, "search-encoder")).toEqual({
    hostname: search.hostname, port: search.port,
    idle_timeout_seconds: configuration.idle_timeout_seconds, supervision: configuration.supervision,
  });
  expect(selectHonoSettings(configuration, "gardener")).toEqual({
    hostname: gardener.hostname, port: gardener.port,
    idle_timeout_seconds: configuration.idle_timeout_seconds, supervision: configuration.supervision,
  });
  expect(selectHonoSettings(configuration, "digest-publisher").port).toBe(8799);
  expect(() => selectHonoSettings(configuration, "assembly" as never)).toThrow();
  expect(selectHonoSettings(similarityMap, "similarity-judge").supervision).toEqual(configuration.supervision);
  expect(selectHonoSettings(configuration, "text-encoder").supervision).toEqual(encoder.supervision);
  expect(selectHonoSettings(configuration, "llama-serving").supervision).toEqual(llama.supervision);
  expect(selectHonoSettings(configuration, "similarity-judge").port).toBe(similarity.port);
  expect(HonoServerConfigSchema.safeParse({ ...configuration, listeners }).success).toBe(false);
  expect(HonoServerConfigSchema.safeParse({
    ...configuration, listeners: { ...configuration.listeners, "similarity-judge": listeners.corpus },
  }).success).toBe(false);
});

test("the committed listener map gives every declared group its own address", async () => {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const origins = new Set<string>();
  for (const group of ApiGroupSchema.options) origins.add(apiOrigin(await loadHonoSettings(root, group)));
  expect(origins.size).toBe(ApiGroupSchema.options.length);
});

test("readiness identifies one selected native module rather than a combined or foreign application", () => {
  const identity: ApiReady = {
    event: "typescript_api_ready", nonce: crypto.randomUUID(), pid: 1234, port: 8787,
    group: "planning", modules: ["planning"], enabled: true,
  };
  expect(ApiReadySchema.parse(identity)).toEqual(identity);
  for (const group of ["top-stories", "digest-publisher", "gardener"]) {
    expect(ApiReadySchema.safeParse({ ...identity, group, modules: [group] }).success).toBe(true);
  }
  expect(ApiReadySchema.safeParse({ ...identity, group: "assembly", modules: ["assembly"] }).success).toBe(false);
  for (const modules of [[], ["machine"], ["planning", "machine"], ["planning", "planning"]]) {
    expect(ApiReadySchema.safeParse({ ...identity, modules }).success).toBe(false);
  }
});

test("legacy evidence preserves its date and absent identity while current records require genuine readiness", () => {
  const schema = createServerEvidenceSchema(z.never());
  const observed: Omit<CurrentServerEvidence<never>,
    "version" | "log_filename" | "listener" | "identity" | "reported_profiles"> = {
    server_name: "hono-server", group: "planning", run_id: "700", attempt: 3,
    started_at: "2026-11-04T00:00:00Z", pid: null, startup: "not_started", startup_ms: null,
    shutdown: "not_started", exit_code: null, log_available: false, error_code: null, cleanup_error_code: null,
  };
  const legacy = schema.parse({
    ...observed, version: "2026-11-04", log_filename: "hono-server_2026_11_04_700_3.log",
  });
  expect(legacy.version).toBe("2026-11-04");
  expect(legacy.reported_profiles).toEqual([]);
  expect(legacy).not.toHaveProperty("identity");
  expect(legacy).not.toHaveProperty("listener");
  const current: CurrentServerEvidence<never> = {
    ...observed, version: "2026-11-07", log_filename: serverLogFilename("planning", observed),
    listener: configuration.listeners.planning, identity: null, reported_profiles: [],
  };
  expect(schema.parse(current)).toEqual(current);
  expect(schema.safeParse({ ...current, startup: "ready" }).success).toBe(false);
  expect(schema.safeParse({ ...current, version: "2026-11-06" }).success).toBe(false);
  expect(schema.safeParse({ ...current, log_filename: legacy.log_filename }).success).toBe(false);
  expect(serverLogFilename("machine", observed)).not.toBe(current.log_filename);
});

test("serveApiApp exposes idle-timeout opt-out bindings only for per_request_opt_out applications", async () => {
  const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  const portA = probe.port!;
  await probe.stop(true);
  const probeB = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  const portB = probeB.port!;
  await probeB.stop(true);

  const boundedIdentity: ApiReady = {
    event: "typescript_api_ready", nonce: crypto.randomUUID(), pid: process.pid, port: portA,
    group: "top-stories", modules: ["top-stories"], enabled: true,
  };
  let boundedBindings: Record<string, boolean> | undefined;
  const bounded = await serveApiApp(
    { hostname: "127.0.0.1", port: portA, idle_timeout_seconds: 1, supervision: configuration.supervision },
    createApiApp({
      identity: boundedIdentity,
      create: () => ({
        maxRequestBodyBytes: 1024,
        idleTimeoutMode: "bounded",
        async fetch(_request, bindings) {
          boundedBindings = {
            disableIdleTimeout: bindings?.disableIdleTimeout !== undefined,
            beginPlanning: bindings?.beginPlanning !== undefined,
            beginDelivery: bindings?.beginDelivery !== undefined,
            stage_origin: bindings?.stage_origin !== undefined,
          };
          return Response.json({ ok: true });
        },
        close: async () => undefined,
      }),
    }),
  );

  const optOutIdentity: ApiReady = {
    event: "typescript_api_ready", nonce: crypto.randomUUID(), pid: process.pid, port: portB,
    group: "guardrails", modules: ["guardrails"], enabled: true,
  };
  const optOut = await serveApiApp(
    { hostname: "127.0.0.1", port: portB, idle_timeout_seconds: 1, supervision: configuration.supervision },
    createApiApp({
      identity: optOutIdentity,
      create: () => ({
        maxRequestBodyBytes: 1024,
        idleTimeoutMode: "per_request_opt_out",
        async fetch(_request, bindings) {
          bindings?.disableIdleTimeout?.();
          await Bun.sleep(1_300);
          return Response.json({
            optOutProvided: bindings?.disableIdleTimeout !== undefined,
          });
        },
        close: async () => undefined,
      }),
    }),
  );

  try {
    const rA = await fetch(`http://127.0.0.1:${bounded.port}/check`);
    expect(rA.status).toBe(200);
    expect(boundedBindings).toEqual({
      disableIdleTimeout: false,
      beginPlanning: false,
      beginDelivery: false,
      stage_origin: true,
    });

    const rB = await fetch(`http://127.0.0.1:${optOut.port}/slow`, { timeout: false });
    expect(rB.status).toBe(200);
    expect(await rB.json()).toEqual({ optOutProvided: true });
  } finally {
    await Promise.all([bounded.stop(true), optOut.stop(true)]);
  }
});
