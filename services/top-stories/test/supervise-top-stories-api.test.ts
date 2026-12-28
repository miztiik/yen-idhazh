/** Does the supervised Top stories listener serve real loopback Top stories requests and retain safe evidence? */
import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRootContext, readCloudEvent, readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import { ServerEventDataSchema } from "@idhazh/serve-pipeline-apis/evidence";
import { HonoServerConfigSchema, HONO_SETTINGS_VERSION, loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { API_HEALTH_PATH, ApiReadySchema } from "@idhazh/serve-pipeline-apis/startup";
import { readTopStoriesDiagnosticEvent } from "../src/create-top-stories-event";
import { readTopStoriesServerEvidence } from "../src/create-top-stories-server-evidence";
import { GET_TOP_STORIES_HEALTH_PATH, SELECT_TOP_STORIES_PATH } from "../src/declare-api-paths";
import { TOP_STORIES_EVENT_SOURCE } from "../src/declare-event-source";
import {
  SelectTopStoriesResponseSchema,
  TopStoriesHealthResponseSchema,
  TopStoriesPolicySchema,
} from "../src/declare-selection-contracts";
import { runTopStoriesTask } from "../src/run-top-stories-task";
import { superviseTopStoriesTask } from "../src/supervise-top-stories-task";
import type { TopStoriesTiming } from "../src/supervise-top-stories-task";

async function reserveFreePort(hostname: string): Promise<number> {
  const reservation = Bun.serve({ hostname, port: 0, fetch: () => new Response() });
  const port = reservation.port!;
  await reservation.stop(true);
  return port;
}

async function createIsolatedAssemblyRoot() {
  const root = await mkdtemp(join(tmpdir(), "top-stories-api-task-"));
  await mkdir(join(root, "config"), { recursive: true });
  await mkdir(join(root, "logs"), { recursive: true });
  for (const name of ["hono-server.json", "top-stories.json"]) {
    await copyFile(new URL(`../../../config/${name}`, import.meta.url), join(root, "config", name));
  }
  const authored = await loadHonoSettings(root, "top-stories");
  const port = await reserveFreePort(authored.hostname);
  const server = { ...authored, port };
  const settingsPath = join(root, "config", "hono-server.json");
  const config = HonoServerConfigSchema.parse(await Bun.file(settingsPath).json());
  if (config.version !== HONO_SETTINGS_VERSION) throw new Error("Expected the current listener map");
  config.listeners["top-stories"].port = port;
  await Bun.write(settingsPath, JSON.stringify(config));
  return {
    root,
    server,
    evidenceDir: join(root, "logs"),
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
}

test("supervised Top stories child handles real loopback selection, relays safe CloudEvents and releases its port", async () => {
  const fixture = await createIsolatedAssemblyRoot();
  const nonce = randomUUID();
  const runContext = createRootContext({ traceState: "assembly=supervised" });
  const requestContext = createRootContext({ traceState: "caller=loopback" });
  const timings: TopStoriesTiming[] = [];
  try {
    const result = await superviseTopStoriesTask({
      root: fixture.root,
      observeSelection: timing => timings.push(timing),
      startup: {
        group: "top-stories",
        nonce,
        directory: "logs",
        server: fixture.server,
        run: {
          run_id: "901",
          attempt: 1,
          started_at: "2026-12-05T16:00:00Z",
          context: runContext,
        },
      },
      request: async (origin, signal) => {
        const sharedHealth = await fetch(new URL(API_HEALTH_PATH, origin), { signal });
        expect(sharedHealth.status).toBe(200);
        const ready = ApiReadySchema.parse((await sharedHealth.json()).identity);
        expect(ready).toMatchObject({
          group: "top-stories",
          modules: ["top-stories"],
          nonce,
          port: fixture.server.port,
          enabled: true,
        });
        expect(ready.pid).not.toBe(process.pid);

        const nativeHealth = await fetch(new URL(GET_TOP_STORIES_HEALTH_PATH, origin), { signal });
        expect(nativeHealth.status).toBe(200);
        expect(TopStoriesHealthResponseSchema.parse(await nativeHealth.json()).status).toBe("ok");

        const response = await fetch(new URL(SELECT_TOP_STORIES_PATH, origin), {
          method: "POST",
          headers: { "Content-Type": "application/json", ...writeTraceContext(requestContext) },
          body: JSON.stringify({
            date: "2026-12-05",
            now: "2026-12-05T16:00:00Z",
            items: [
              {
                item_id: "loop-1",
                section_id: "policy",
                title: "SECRET_HEADLINE_DO_NOT_LOG major treaty signed",
                summary_has_readable_text: true,
                source_id: "feed-a",
                source_name: "Paper A",
                published_at: "2026-12-05T15:00:00Z",
                time_source: "feed",
                band: "high",
                truncated: false,
                rank_score: 0.85,
                carried_by: 2,
                same_story_as: null,
              },
              {
                item_id: "loop-2",
                section_id: "energy",
                title: "Grid storage milestone",
                summary_has_readable_text: true,
                source_id: "feed-b",
                source_name: "Paper B",
                published_at: "2026-12-05T14:00:00Z",
                time_source: "feed",
                band: "high",
                truncated: false,
                rank_score: 0.75,
                carried_by: 2,
                same_story_as: null,
              },
              {
                item_id: "loop-3",
                section_id: "markets",
                title: "Bond auction closes",
                summary_has_readable_text: true,
                source_id: "feed-c",
                source_name: "Paper C",
                published_at: "2026-12-05T13:00:00Z",
                time_source: "feed",
                band: "high",
                truncated: false,
                rank_score: 0.65,
                carried_by: 2,
                same_story_as: null,
              },
            ],
            story_clusters: [
              {
                anchor_item_id: "loop-1",
                member_item_ids: ["loop-1", "loop-1-m2", "loop-1-m3"],
                faithful_outlets_today: 7,
                total_outlets_today: 7,
                newsrooms_today: 7,
                story_newsrooms: 7,
                earlier_outlets_36h: 0,
                centroid_mean_cosine: 0.94,
                centroid_min_cosine: 0.9,
                unique_summary_count: 6,
                median_summary_words: 55,
              },
            ],
            watchlist: [],
            desk_names: { policy: "Policy", energy: "Energy", markets: "Markets" },
            policy: TopStoriesPolicySchema.parse({ lead_full_newsrooms: 10 }),
          }),
          signal,
        });
        expect(response.status).toBe(200);
        const receiving = readTraceContext({ traceparent: response.headers.get("traceparent") ?? undefined });
        const selection = SelectTopStoriesResponseSchema.parse(await response.json());
        return { pid: ready.pid, selection, receiving };
      },
    });

    expect(result.selection.leads.map(lead => lead.item_id)).toEqual(["loop-1", "loop-2", "loop-3"]);
    expect(result.selection.leads[0]!.reason).toBe("Seven of our sources covered this story today.");
    expect(() => process.kill(result.pid, 0)).toThrow();

    // Confirm the port is released immediately after supervision ends.
    const replacement = Bun.serve({
      hostname: fixture.server.hostname,
      port: fixture.server.port,
      fetch: () => new Response("released"),
    });
    await replacement.stop(true);

    const [evidence] = await readTopStoriesServerEvidence(fixture.evidenceDir, { run_id: "901", attempt: 1 });
    if (evidence === undefined) throw new Error("Assembly supervision must retain server evidence");
    expect(evidence).toMatchObject({
      group: "top-stories",
      startup: "ready",
      shutdown: "stopped",
      exit_code: 0,
      error_code: null,
      cleanup_error_code: null,
      log_available: true,
    });

    const logText = await readFile(join(fixture.evidenceDir, evidence.log_filename), "utf8");
    expect(logText).not.toContain("SECRET_HEADLINE_DO_NOT_LOG");
    const parsedLines = logText.trim().split("\n").map(line => JSON.parse(line));
    const lifecycleEvents = parsedLines
      .filter(entry => entry.type === "hono.server")
      .map(entry => readCloudEvent(entry, value => ServerEventDataSchema.parse(value)));
    const nativeEvents = parsedLines
      .filter(entry => entry.type === "top_stories_selection_completed")
      .map(readTopStoriesDiagnosticEvent);

    expect(lifecycleEvents.some(entry => entry.data.phase === "ready" && entry.data.group === "top-stories")).toBe(true);
    expect(lifecycleEvents.some(entry => entry.data.phase === "stopped" && entry.data.exit_code === 0)).toBe(true);
    expect(nativeEvents).toHaveLength(1);
    expect(nativeEvents[0]!.source).toBe(TOP_STORIES_EVENT_SOURCE);
    if (nativeEvents[0]!.type !== "top_stories_selection_completed") throw new Error("Expected completion event");
    expect(nativeEvents[0]!.data.selected_count).toBe(3);
    expect(timings).toHaveLength(1);
    expect(result.receiving?.traceId).toBe(requestContext.traceId);
    expect(result.receiving?.spanId).not.toBe(requestContext.spanId);
    expect(timings[0]).toMatchObject({
      operation: result.receiving, elapsed_ms: nativeEvents[0]!.data.duration_ms, outcome: "success",
    });
  } finally {
    await fixture.cleanup();
  }
}, 30_000);

test("runTopStoriesTask injects the live Top stories origin into one trusted command and cleans up", async () => {
  const fixture = await createIsolatedAssemblyRoot();
  const script = `
    const origin = process.env.IDHAZH_TOP_STORIES_API_ORIGIN;
    if (!origin) process.exit(11);
    const response = await fetch(origin + ${JSON.stringify(GET_TOP_STORIES_HEALTH_PATH)});
    if (response.status !== 200) process.exit(12);
    const body = await response.json();
    if (body.status !== "ok") process.exit(13);
  `;
  try {
    const exitCode = await runTopStoriesTask({
      root: fixture.root,
      runId: "902",
      attempt: 1,
      command: [process.execPath, "-e", script],
    });
    expect(exitCode).toBe(0);
    // Confirm the committed repo root also loads Top stories settings cleanly.
    const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
    const committed = await loadHonoSettings(repoRoot, "top-stories");
    expect(committed.port).toBe(8790);
  } finally {
    await fixture.cleanup();
  }
}, 30_000);
