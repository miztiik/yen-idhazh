/** Are accepted diagnostics mirrored safely, append-only and optional? */
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { createCloudEvent, createRootContext, readCloudEvent } from "@idhazh/common-contracts";
import { ServerEventDataSchema, serverLogFilename } from "../src/server-evidence";
import type { ServerRun } from "../src/server-evidence";
import { createRequestFailureEvent, readRequestFailureEvent } from "../src/create-request-failure-event";
import { recordEventLine, RUN_LOG_ENV } from "../src/record-event-line";
import { RUN_LOG_SETTINGS_VERSION, RunLogSettingsSchema } from "../src/load-run-log-settings";

async function writeEvents(directory: string, run: ServerRun, moduleLine?: string, annotate = false) {
  const child = Bun.spawn([process.execPath, fileURLToPath(new URL("./write-server-events.ts", import.meta.url))], {
    stdin: new Blob([JSON.stringify({ directory, run, source: "/fixtures/typescript-api",
      ...(moduleLine === undefined ? {} : { module_line: moduleLine }), ...(annotate ? { annotate } : {}) })]),
    stdout: "pipe", stderr: "pipe",
  });
  const [output, error, code] = await Promise.all([
    new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
  ]);
  expect(code, error).toBe(0);
  return { result: JSON.parse(output), error };
}

test("server restarts append identical live CloudEvents without private bodies or headers", async () => {
  const directory = await mkdtemp(join(tmpdir(), "api-events-"));
  const run = { run_id: "700", attempt: 3, started_at: "2026-11-04T23:59:59Z", context: createRootContext() };
  try {
    const first = await writeEvents(directory, run, JSON.stringify({
      phase: "module_failed", severity: "error", code: "RECORDED_FAILURE", article_text: "PRIVATE_BODY",
      headers: { authorization: "PRIVATE_HEADER" },
    }));
    const second = await writeEvents(directory, run);
    const text = await readFile(join(directory, serverLogFilename("machine", run)), "utf8");
    expect(text).toBe(first.error + second.error);
    expect(first.result.available).toBe(true);
    expect(text).not.toContain("PRIVATE_BODY");
    expect(text).not.toContain("PRIVATE_HEADER");
    const events = text.trim().split("\n").map(line => readCloudEvent(JSON.parse(line), value => ServerEventDataSchema.parse(value)));
    for (const event of events) expect(event.data).not.toHaveProperty("pid");
    expect(new Set(events.map(event => event.id)).size).toBe(events.length);
    expect(events.filter(event => event.data.phase === "starting")).toHaveLength(2);
    expect(events.every(event => event.source === "/fixtures/typescript-api")).toBe(true);
    expect(events.find(event => event.data.code === "RECORDED_FAILURE")?.data.severity).toBe("error");
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("an unavailable file is a safe stderr warning and does not change successful work", async () => {
  const directory = await mkdtemp(join(tmpdir(), "api-events-"));
  const run = { run_id: "700", attempt: 3, started_at: "2026-11-04T00:00:00Z", context: createRootContext() };
  try {
    await mkdir(join(directory, serverLogFilename("machine", run)));
    const { result, error } = await writeEvents(directory, run);
    expect(result.available).toBe(false);
    const events = error.trim().split("\n").map(line => readCloudEvent(JSON.parse(line), value => ServerEventDataSchema.parse(value)));
    expect(events.filter(event => event.data.phase === "log_unavailable")).toHaveLength(1);
    expect(events.at(-1)?.data).toMatchObject({ phase: "stopped", exit_code: 0 });
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("invalid diagnostic JSON remains a safe warning", async () => {
  const directory = await mkdtemp(join(tmpdir(), "api-events-"));
  const run = { run_id: "700", attempt: 3, started_at: "2026-11-04T00:00:00Z", context: createRootContext() };
  try {
    const { error } = await writeEvents(directory, run, "PRIVATE_INVALID_JSON");
    const events = error.trim().split("\n").map(line => readCloudEvent(JSON.parse(line), value => ServerEventDataSchema.parse(value)));
    expect(events.find(event => event.data.phase === "module_failed")?.data)
      .toMatchObject({ severity: "warning", code: "CHILD_DIAGNOSTIC_INVALID" });
    expect(error).not.toContain("PRIVATE_INVALID_JSON");
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("a lifecycle event from a server the child runs is relayed as it stands", async () => {
  const directory = await mkdtemp(join(tmpdir(), "api-nested-"));
  const run = { run_id: "700", attempt: 3, started_at: "2026-11-05T00:00:00Z", context: createRootContext() };
  const nested = createCloudEvent({
    source: "/services/serve-pipeline-apis", type: "hono.server", context: createRootContext(),
    data: {
      server_name: "hono-server", group: "text-encoder", run_id: "700", attempt: 3,
      severity: "info", phase: "ready", duration_ms: 1, exit_code: null, code: null,
    },
    parseData: value => ServerEventDataSchema.parse(value),
  });
  try {
    const { error } = await writeEvents(directory, run, JSON.stringify(nested));
    expect(error.trim().split("\n").map(line => JSON.parse(line))[1]).toEqual(nested);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("an opted-in writer puts its caller's lines around a native event, only around one, and never into the log file", async () => {
  const directory = await mkdtemp(join(tmpdir(), "api-annotated-"));
  const run = { run_id: "700", attempt: 3, started_at: "2026-11-04T00:00:00Z", context: createRootContext() };
  try {
    const { error } = await writeEvents(directory, run, JSON.stringify({ native: "old-days" }), true);
    const lines = error.trim().split("\n");
    const at = lines.findIndex(line => line.startsWith("{") && JSON.parse(line).type === "fixture_native");
    expect(at).toBeGreaterThan(0);
    expect([lines[at - 1], lines[at + 1]]).toEqual(["::group::old-days", "::endgroup::"]);
    // The lifecycle events around it carry no line of the caller's.
    expect(lines.filter(line => line.startsWith("::"))).toEqual(["::group::old-days", "::endgroup::"]);
    const log = await readFile(join(directory, serverLogFilename("machine", run)), "utf8");
    expect(log).not.toContain("::");
    expect(log.trim().split("\n").map(line => JSON.parse(line).type)).toContain("fixture_native");
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("a writer that does not opt in writes a native event alone, as every group did before the hook existed", async () => {
  const directory = await mkdtemp(join(tmpdir(), "api-plain-"));
  const run = { run_id: "700", attempt: 3, started_at: "2026-11-04T00:00:00Z", context: createRootContext() };
  try {
    const { error } = await writeEvents(directory, run, JSON.stringify({ native: "old-days" }));
    const lines = error.trim().split("\n");
    expect(lines.filter(line => line.startsWith("::"))).toEqual([]);
    expect(lines.filter(line => JSON.parse(line).type === "fixture_native")).toHaveLength(1);
    expect(await readFile(join(directory, serverLogFilename("machine", run)), "utf8")).toBe(`${error}`);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("a run log that cannot be written leaves the whole line on the console", () => {
  process.env[RUN_LOG_ENV] = tmpdir();
  try {
    expect(recordEventLine({ type: "fixture" })).toBe('{"type":"fixture"}');
  } finally { delete process.env[RUN_LOG_ENV]; }
});

test("the console shows a short line only once the run log holds the event whole", async () => {
  const root = await mkdtemp(join(tmpdir(), "run-log-"));
  const event = {
    specversion: "1.0", id: "e-1", source: "/services/fixture", type: "hono.server", time: "2026-12-25T00:00:00Z",
    data: { server_name: "hono-server", group: "gardener", phase: "ready", code: null },
  };
  try {
    await mkdir(join(root, "config"));
    await writeFile(join(root, "config", "run-log.json"), JSON.stringify({
      version: RUN_LOG_SETTINGS_VERSION, console: "short", short_omits: ["specversion", "id", "source", "data.server_name"],
    }));
    expect(recordEventLine(event, undefined, root)).toBe(JSON.stringify(event));
    process.env[RUN_LOG_ENV] = join(root, "events.log");
    expect(recordEventLine(event, undefined, root))
      .toBe('{"time":"2026-12-25T00:00:00Z","type":"hono.server","group":"gardener","phase":"ready"}');
    expect(await readFile(join(root, "events.log"), "utf8")).toBe(`${JSON.stringify(event)}\n`);
    expect(RunLogSettingsSchema.safeParse(
      await Bun.file(new URL("../../../config/run-log.json", import.meta.url)).json(),
    ).success).toBe(true);
  } finally {
    delete process.env[RUN_LOG_ENV];
    await rm(root, { recursive: true, force: true });
  }
});

test("native request failures use the listener source and the relay preserves the previous source", async () => {
  const directory = await mkdtemp(join(tmpdir(), "api-native-failure-"));
  const run = { run_id: "700", attempt: 3, started_at: "2026-11-05T00:00:00Z", context: createRootContext() };
  const context = createRootContext({ traceState: "request=retained" });
  const event = createRequestFailureEvent({ context });
  expect(createRequestFailureEvent({ context }).id).not.toBe(event.id);
  expect(event.data).toEqual({ code: "API_OPERATION_FAILED" });
  expect(event.source).toBe("/services/serve-pipeline-apis");
  expect(readRequestFailureEvent(JSON.parse(JSON.stringify(event)))).toEqual(event);
  const previous = { ...event, source: "/services/typescript-api" as const };
  expect(readRequestFailureEvent(JSON.parse(JSON.stringify(previous)))).toEqual(previous);
  for (const fields of [
    { source: "has spaces" }, { source: "/services/data-delivery" }, { traceparent: "invalid" },
    { type: "unknown" }, { data: { code: "PRIVATE_EXCEPTION" } },
  ]) expect(() => readRequestFailureEvent({ ...event, ...fields })).toThrow();
  try {
    const accepted = await writeEvents(directory, run, JSON.stringify(previous));
    const lines = accepted.error.trim().split("\n").map(line => JSON.parse(line));
    expect(lines[1]).toEqual(previous);
    expect(lines).toHaveLength(3);
    const rejected = await writeEvents(directory, run, JSON.stringify({
      ...previous, data: { ...previous.data, body: "PRIVATE_BODY" },
    }));
    expect(rejected.error).toContain("CHILD_DIAGNOSTIC_INVALID");
    expect(rejected.error).not.toContain("PRIVATE_BODY");
    expect(await readFile(join(directory, serverLogFilename("machine", run)), "utf8"))
      .toBe(accepted.error + rejected.error);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
