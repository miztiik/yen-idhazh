/** Do shared-only HTTP children retain their lifetime, diagnostics and failure evidence? */
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRootContext, readCloudEvent, readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import { readRequestFailureEvent } from "../src/create-request-failure-event";
import { RequestCompletionEventSchema } from "../src/create-request-completion-event";
import { z } from "zod";
import { ApiHostStartupSchema, enabledModules } from "../src/api-startup";
import { apiOrigin, loadHonoSettings, SupervisionSettingsSchema } from "../src/load-settings";
import { RUN_LOG_ENV } from "@idhazh/common-contracts/write-event-line";
import { readApiReadiness } from "../src/read-api-readiness";
import { readServerEvidence } from "../src/read-server-evidence";
import { createServerEvidenceSchema, ServerEventDataSchema, serverEvidenceFilename } from "../src/server-evidence";
import { superviseApiTask } from "../src/supervise-api-task";
import { superviseHttpChild } from "../src/supervise-http-child";
import type { HttpChildObservation } from "../src/supervise-http-child";
import { HOST_CLOSED_FILENAME, HostClosedSchema, HostFailure, HostStartupSchema, hostFailure } from "./run-host-lifetime";
import type { HostStartup } from "./run-host-lifetime";

const serverEntry = fileURLToPath(new URL("./run-host-lifetime.ts", import.meta.url));
const sharedSettings = await loadHonoSettings(fileURLToPath(new URL("../../../", import.meta.url)), "machine");
const supervision = SupervisionSettingsSchema.parse({
  ...sharedSettings.supervision,
  readiness_timeout_ms: 10_000, shutdown_timeout_ms: 5_000, forced_exit_timeout_ms: 3_000,
});
const evidenceSchema = createServerEvidenceSchema(z.never());
const diagnosticSchema = ServerEventDataSchema.pick({ phase: true, code: true, severity: true }).strip();
type HostFixture = { root: string; startup: HostStartup };

async function withHost(
  overrides: Partial<Pick<HostStartup, "startup_delay_ms" | "close_delay_ms">>,
  exercise: (fixture: HostFixture) => Promise<void>,
) {
  const root = resolve(await mkdtemp(".host-lifetime-"));
  try {
    const reservation = Bun.serve({ hostname: sharedSettings.hostname, port: 0, fetch: () => new Response() });
    const port = reservation.port!;
    await reservation.stop(true);
    const startup = HostStartupSchema.parse({
      server: { ...sharedSettings, port, idle_timeout_seconds: 5, supervision },
      run: { run_id: "shared-host", attempt: 1, started_at: "2026-11-05T00:00:00Z", context: createRootContext() },
      directory: "evidence", group: "machine", nonce: crypto.randomUUID(),
      startup_delay_ms: 0, close_delay_ms: 0, max_request_body_bytes: 1024,
      ...overrides,
    });
    await mkdir(join(root, startup.directory));
    await exercise({ root, startup });
  } finally { await rm(root, { recursive: true, force: true }); }
}

function childInput({ root, startup }: HostFixture) {
  return {
    root, startup, serverEntry, kind: "TYPESCRIPT_API" as const,
    supervision: startup.server.supervision, maxControlBytes: 4096, failure: hostFailure,
    ready: (message: unknown, pid: number, signal: AbortSignal) => readApiReadiness({
      message, expected: {
        event: "typescript_api_ready", nonce: startup.nonce, pid, port: startup.server.port,
        group: startup.group, modules: enabledModules(startup.group), enabled: true,
      },
      server: startup.server, context: startup.run.context, kind: "TYPESCRIPT_API", failure: hostFailure, signal,
    }),
  };
}

function taskInput(fixture: HostFixture) {
  return {
    ...childInput(fixture), evidenceSchema,
    decodeDiagnostic(raw: unknown) {
      const diagnostic = diagnosticSchema.safeParse(raw);
      return diagnostic.success ? { kind: "event" as const, data: diagnostic.data } : { kind: "invalid" as const };
    },
  };
}

async function retained({ root, startup }: HostFixture) {
  const directory = join(root, startup.directory);
  const evidence = evidenceSchema.parse(await Bun.file(join(directory, serverEvidenceFilename("machine"))).json());
  expect(await readServerEvidence(directory, evidenceSchema, startup.run)).toEqual([evidence]);
  const log = await readFile(join(directory, evidence.log_filename), "utf8");
  const rawEvents = log.trim().split("\n").map(line => JSON.parse(line));
  const events = rawEvents.filter(event => event.type === "hono.server")
    .map(event => readCloudEvent(event, value => ServerEventDataSchema.parse(value)));
  const requestFailures = rawEvents.filter(event => event.type === "typescript_api_request_failed").map(readRequestFailureEvent);
  const requests = rawEvents.filter(event => event.type === "api_request_completed")
    .map(event => RequestCompletionEventSchema.parse(event).data);
  expect(events.length + requestFailures.length + requests.length).toBe(rawEvents.length);
  return { evidence, log, events, requestFailures, requests };
}

async function assertReleased(fixture: HostFixture, pid: number | null) {
  if (pid === null) throw new Error("No owned child was observed");
  try { process.kill(pid, 0); throw new Error("Owned child still exists"); }
  catch (error) { expect(error).toMatchObject({ code: "ESRCH" }); }
  const replacement = Bun.serve({
    hostname: fixture.startup.server.hostname, port: fixture.startup.server.port,
    fetch: () => new Response("replacement"),
  });
  try {
    expect(await (await fetch(apiOrigin(fixture.startup.server), { signal: AbortSignal.timeout(5_000) })).text())
      .toBe("replacement");
  } finally { await replacement.stop(true); }
}

test("private startup rejects missing or invalid server.supervision by field name", () => {
  const { supervision: controls, ...server } = sharedSettings;
  const startup = {
    server: sharedSettings, directory: "evidence",
    run: { run_id: "shared-startup", attempt: 1, started_at: "2026-11-05T00:00:00Z", context: createRootContext() },
  };
  expect(ApiHostStartupSchema.parse(startup).server.supervision).toEqual(controls);
  const invalid = [
    { server, path: "server.supervision" },
    { server: { ...server, supervision: null }, path: "server.supervision" },
    { server: { ...server, supervision: { ...controls, readiness_timeout_ms: 0 } }, path: "server.supervision.readiness_timeout_ms" },
    { server: { ...server, supervision: { ...controls, shutdown_timeout_ms: -1 } }, path: "server.supervision.shutdown_timeout_ms" },
    { server: { ...server, supervision: { ...controls, forced_exit_timeout_ms: 1.5 } }, path: "server.supervision.forced_exit_timeout_ms" },
  ];
  for (const input of invalid) {
    const result = ApiHostStartupSchema.safeParse({ ...startup, server: input.server });
    expect(result.success, input.path).toBe(false);
    if (result.success) throw new Error(`Startup accepted invalid ${input.path}`);
    expect(result.error.issues.map(issue => issue.path.join("."))).toContain(input.path);
  }
});

test("shared hosting awaits cancelled work, application close and the final diagnostic", async () => {
  await withHost({}, async fixture => {
    const receiving = createRootContext({ traceState: "host=receiving" });
    let pending: Promise<Response> | undefined;
    const result = await superviseApiTask({
      ...taskInput(fixture),
      async request(origin, signal) {
        const deadline = AbortSignal.any([signal, AbortSignal.timeout(5_000)]);
        const response = await fetch(origin, {
          method: "POST", body: "PRIVATE_REQUEST_BODY", headers: { authorization: "PRIVATE_HEADER" }, signal: deadline,
        });
        expect(response.status).toBe(200);
        const value: unknown = await response.json();
        const failed = await fetch(new URL("/fail", origin), { signal: deadline, headers: writeTraceContext(receiving) });
        expect(failed.status).toBe(500);
        expect(failed.headers.get("cache-control")).toBe("no-store");
        expect(await failed.json()).toEqual({ code: "API_OPERATION_FAILED" });
        pending = fetch(new URL("/wait", origin), { signal: deadline });
        void pending.catch(() => {});
        expect((await fetch(new URL("/entered", origin), { signal: deadline })).status).toBe(204);
        return value;
      },
    });
    await pending?.catch(() => {});
    expect(result).toEqual({ body: "PRIVATE_REQUEST_BODY", origin: apiOrigin(fixture.startup.server) });
    const { evidence, log, events, requestFailures, requests } = await retained(fixture);
    expect(requests.map(({ group, method, path, status }) => [group, method, path, status])).toEqual(expect.arrayContaining([
      ["machine", "POST", "/", 200], ["machine", "GET", "/fail", 500],
    ]));
    expect(requestFailures[0]).toMatchObject({
      source: "/services/serve-pipeline-apis", data: { code: "API_OPERATION_FAILED" },
    });
    const failureOperation = readTraceContext({
      traceparent: requestFailures[0]?.traceparent, tracestate: requestFailures[0]?.tracestate,
    });
    expect(failureOperation).toMatchObject({ traceId: receiving.traceId, traceState: receiving.traceState });
    expect(failureOperation?.spanId).not.toBe(receiving.spanId);
    expect(evidence).toMatchObject({
      startup: "ready", shutdown: "stopped", exit_code: 0, error_code: null,
      cleanup_error_code: null, log_available: true, reported_profiles: [],
    });
    const closed = HostClosedSchema.parse(await Bun.file(join(fixture.root, "evidence", HOST_CLOSED_FILENAME)).json());
    expect(evidence.pid).toBe(closed.pid);
    expect(closed).toMatchObject({
      parent_cancelled: true, application_cancelled: true, request_cancelled: true, close_calls: 1,
    });
    expect(events.some(event => event.data.code === "HOST_CLOSED")).toBe(true);
    expect(events.some(event => event.data.phase === "ready")).toBe(true);
    expect(events.every(event => event.source === "/services/serve-pipeline-apis")).toBe(true);
    for (const secret of ["PRIVATE_REQUEST_BODY", "PRIVATE_HEADER", "PRIVATE_OPERATION_FAILURE"]) {
      expect(log).not.toContain(secret);
    }
    await assertReleased(fixture, evidence.pid);
  });
}, 25_000);

test("the run log keeps each line of a supervised server once, as the server log keeps it", async () => {
  await withHost({}, async fixture => {
    const runLog = join(fixture.root, "run-log", "events.log");
    process.env[RUN_LOG_ENV] = runLog;
    try {
      await superviseApiTask({
        ...taskInput(fixture),
        async request(origin, signal) {
          return (await fetch(origin, { method: "POST", body: "x", signal })).status;
        },
      });
    } finally { delete process.env[RUN_LOG_ENV]; }
    const { log, requests } = await retained(fixture);
    expect(requests.map(({ method }) => method)).toContain("POST");
    expect(await readFile(runLog, "utf8")).toBe(log);
  });
}, 25_000);

test("a readiness deadline retains failed-startup evidence and reaps the child", async () => {
  await withHost({ startup_delay_ms: 1000 }, async fixture => {
    await expect(superviseApiTask({
      ...taskInput(fixture), supervision: { ...fixture.startup.server.supervision, readiness_timeout_ms: 50 },
      async request() { throw new Error("A request must not run before readiness"); },
    })).rejects.toMatchObject({ code: "TYPESCRIPT_API_READY_TIMEOUT" });
    const { evidence } = await retained(fixture);
    expect(evidence).toMatchObject({
      startup: "failed", shutdown: "stopped", error_code: "TYPESCRIPT_API_READY_TIMEOUT", cleanup_error_code: null,
    });
    expect(await Bun.file(join(fixture.root, "evidence", HOST_CLOSED_FILENAME)).exists()).toBe(false);
    await assertReleased(fixture, evidence.pid);
  });
}, 25_000);

test("a failed request retains both causes when its exact child needs forced cleanup", async () => {
  // Already listening when the child's port is chosen, so the child is never given this port.
  const unrelated = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("unrelated") });
  try {
    await withHost({ close_delay_ms: 10_000 }, async fixture => {
      const original = new HostFailure("HOST_TASK_FAILED", "Task request failed");
      const error: unknown = await superviseApiTask({
        ...taskInput(fixture), supervision: { ...fixture.startup.server.supervision, shutdown_timeout_ms: 300 },
        async request() { throw original; },
      }).catch((failure: unknown) => failure);
      expect(error).toBeInstanceOf(HostFailure);
      if (!(error instanceof HostFailure)) throw new Error("The failure policy did not retain the task failure");
      expect(error.code).toBe(original.code);
      expect(error.cause).toBeInstanceOf(AggregateError);
      if (!(error.cause instanceof AggregateError)) throw new Error("Cleanup lost one of the failure causes");
      expect(error.cause.errors).toEqual([original, expect.objectContaining({ code: "TYPESCRIPT_API_SHUTDOWN_TIMEOUT" })]);
      const { evidence, events } = await retained(fixture);
      expect(evidence).toMatchObject({
        startup: "ready", shutdown: "forced", error_code: original.code, cleanup_error_code: "TYPESCRIPT_API_CLEANUP_FAILED",
      });
      expect(evidence.exit_code).not.toBeNull();
      expect(evidence.exit_code).not.toBe(0);
      expect(events.some(event => event.data.phase === "forced")).toBe(true);
      expect(events.some(event => event.data.code === "HOST_CLOSE_STARTED")).toBe(true);
      expect(await Bun.file(join(fixture.root, "evidence", HOST_CLOSED_FILENAME)).exists()).toBe(false);
      expect(await (await fetch(`http://127.0.0.1:${unrelated.port}`, { signal: AbortSignal.timeout(5_000) })).text())
        .toBe("unrelated");
      await assertReleased(fixture, evidence.pid);
    });
  } finally { await unrelated.stop(true); }
}, 25_000);

test("child lines written after the parent reads a file stream still arrive", async () => {
  await withHost({}, async fixture => {
    const diagnostics: string[] = [];
    await superviseHttpChild({
      ...childInput(fixture), diagnostics: line => diagnostics.push(line),
      async request(origin, signal) {
        for (const step of [1, 2, 3]) {
          await fetch(new URL(`/log/${step}`, origin), { signal });
          await new Response(Bun.file(serverEntry).stream()).text();
        }
      },
    });
    expect(diagnostics.filter(line => line.startsWith("STEP")).map(line => line.trim())).toEqual(["STEP 1", "STEP 2", "STEP 3"]);
  });
}, 25_000);

test("caller cancellation aborts the real request and drains diagnostics before returning", async () => {
  await withHost({}, async fixture => {
    const cancellation = new AbortController();
    const observations: HttpChildObservation[] = [];
    const diagnostics: string[] = [];
    let pending: Promise<Response> | undefined;
    await expect(superviseHttpChild({
      ...childInput(fixture), signal: cancellation.signal,
      observe: event => observations.push(event), diagnostics: line => diagnostics.push(line),
      async request(origin, signal) {
        const deadline = AbortSignal.any([signal, AbortSignal.timeout(5_000)]);
        pending = fetch(new URL("/wait", origin), { signal: deadline });
        void pending.catch(() => {});
        await fetch(new URL("/entered", origin), { signal: deadline });
        cancellation.abort(new Error("PRIVATE_CANCEL_REASON"));
        return await pending;
      },
    })).rejects.toMatchObject({ code: "HOST_CANCELLED" });
    await pending?.catch(() => {});
    expect(observations.map(event => event.phase)).toEqual(["started", "ready", "stopping", "stopped"]);
    const closed = HostClosedSchema.parse(await Bun.file(join(fixture.root, "evidence", HOST_CLOSED_FILENAME)).json());
    expect(closed).toMatchObject({ parent_cancelled: true, application_cancelled: true, request_cancelled: true, close_calls: 1 });
    expect(observations.every(event => event.pid === closed.pid)).toBe(true);
    expect(JSON.parse(diagnostics.at(-1)!)).toEqual({ phase: "stopping", severity: "info", code: "HOST_CLOSED" });
    expect(diagnostics.join("\n")).not.toContain("PRIVATE_CANCEL_REASON");
    await assertReleased(fixture, closed.pid);
  });
}, 25_000);

test("an owned child exit interrupts output finalization and waits for rollback before teardown", async () => {
  await withHost({}, async fixture => {
    const output = join(fixture.root, "result.json");
    const order: string[] = [];
    let exitCode: number | undefined;
    const error: unknown = await superviseHttpChild({
      ...childInput(fixture), awaitRequestSettlement: true,
      observe: event => {
        order.push(event.phase);
        if (event.phase === "stopped") exitCode = event.exit_code;
      },
      async request(_origin, signal, ready) {
        try {
          await Bun.write(output, "{}");
          process.kill(ready.pid, "SIGKILL");
          if (!signal.aborted) {
            await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
          }
          signal.throwIfAborted();
        } finally {
          await rm(output);
          order.push("rolled-back");
        }
      },
    }).catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(HostFailure);
    expect(error).toMatchObject({ code: "TYPESCRIPT_API_CHILD_EXIT", cause: undefined });
    expect(order).toEqual(["started", "ready", "rolled-back", "stopping", "stopped"]);
    expect(exitCode).toBeNumber();
    expect(exitCode).not.toBe(0);
    expect(await Bun.file(output).exists()).toBe(false);
  });
}, 25_000);
