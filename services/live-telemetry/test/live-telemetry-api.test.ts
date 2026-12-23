/** Does the workflow entry start a real listener and keep the report and step outputs it needs? */
import { afterEach, expect, test } from "bun:test";
import { copyFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { HonoServerConfigSchema, HONO_SETTINGS_VERSION, loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { createLiveApp } from "../src/create-live-app";
import type { LiveDiagnosticEvent } from "../src/create-live-event";
import { GET_LIVE_SCHEMA_PATH, PUBLISH_LIVE_SNAPSHOT_PATH } from "../src/declare-api-paths";
import { LiveRefusalSchema, LiveSnapshotReportSchema } from "../src/declare-live-contracts";
import { runNameLiveDelivery } from "../src/run-name-live-delivery";
import { runPublishLiveSnapshot } from "../src/run-publish-live-snapshot";
import { config, gitRunner, liveRepository, removeRepositories } from "./live-repository";

afterEach(removeRepositories);

test("a command that cannot run is refused with one safe code and event", async () => {
  const repo = await liveRepository({ liveBranch: "main" });
  const events: LiveDiagnosticEvent[] = [];
  const app = createLiveApp({
    config, root: repo.work, git: gitRunner(repo.work), record: { stateRoot: "state", deliver: false },
    writeEvent: event => events.push(event),
  });
  const send = (body: string) => app.fetch(new Request(`http://127.0.0.1:8803${PUBLISH_LIVE_SNAPSHOT_PATH}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body,
  }));
  for (const [body, status, code] of [
    ["{", 400, "LIVE_INVALID_REQUEST"],
    [JSON.stringify({ version: "2026-12-23", record_commit: { base: "a".repeat(40), commit: "a".repeat(40) } }), 400,
      "LIVE_INVALID_REQUEST"],
    [JSON.stringify({ version: "2026-12-23" }), 409, "LIVE_BRANCH_REFUSED"],
  ] as const) {
    const response = await send(body);
    expect([response.status, LiveRefusalSchema.parse(await response.json()).code]).toEqual([status, code]);
  }
  expect(events.map(event => event.type)).toEqual(Array(3).fill("live_telemetry_failed"));
  expect(events.map(event => event.type === "live_telemetry_failed" ? event.data.cause : []))
    .toEqual([["SyntaxError"], ["ZodError"], ["RefusedBranchError"]]);
  expect((await app.fetch(new Request(`http://127.0.0.1:8803${GET_LIVE_SCHEMA_PATH}`))).status).toBe(200);
}, 120_000);

test("a supervised live telemetry API publishes a dry run and keeps its report for the record step", async () => {
  const repo = await liveRepository();
  await copyFile(new URL("../../../config/hono-server.json", import.meta.url), join(repo.work, "config", "hono-server.json"));
  const { hostname } = await loadHonoSettings(repo.work, "live-telemetry");
  const reservation = Bun.serve({ hostname, port: 0, fetch: () => new Response() });
  const port = reservation.port!;
  await reservation.stop(true);
  const path = join(repo.work, "config", "hono-server.json");
  const map = HonoServerConfigSchema.parse(await Bun.file(path).json());
  if (map.version !== HONO_SETTINGS_VERSION) throw new Error("Expected the current listener map");
  map.listeners["live-telemetry"].port = port;
  await Bun.write(path, JSON.stringify(map));

  const env = { GITHUB_RUN_ID: "42", GITHUB_RUN_ATTEMPT: "1" };
  expect(await runNameLiveDelivery(repo.work, env)).toBe("");
  const result = "backend/var/live-telemetry-result.json";
  expect(await runPublishLiveSnapshot(repo.work, env, { resultFile: result, dryRun: true, today: "2026-11-12" })).toBe("");
  const report = LiveSnapshotReportSchema.parse(JSON.parse(await readFile(join(repo.work, result), "utf8")));
  expect(report).toMatchObject({ status: "dry-run", ledger_count: 0, set_aside_count: 0 });
}, 180_000);
