/** Does real loopback delivery reuse verified metadata, the existing Git engine and owned-child cleanup? */
import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createRootContext, PLANNER_API_PATHS, DELIVERY_API_PATHS, PLANNER_API_PREFIX, PlannerErrorResponseSchema, readCloudEvent, readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import { PIPELINE_API_EVENT_SOURCE } from "../../serve-pipeline-apis/src/declare-event-source";
import { createSafePersistApp } from "../scripts/safe-persist-http-api";
import { createDeliveryCompletionEvent, DeliveryCompletionDiagnosticSchema, readDeliveryEvent } from "../scripts/safe-persist-http-diagnostic";
import type { DeliveryEventOutput, DeliveryEvent } from "../scripts/safe-persist-http-diagnostic";
import { deliverWorkflowMetadataHttp } from "../scripts/safe-persist-http-client";
import { finalizeRunOutput } from "../scripts/finalize-run-output";
import {
  MetadataDeliveryResultSchema, SafePersistHttpReadySchema, SafePersistHttpRequestSchema,
  SafePersistHttpStartupSchema,
} from "../scripts/feed-ingest-plan-delivery-result";
import type { SafePersistHttpRequest } from "../scripts/feed-ingest-plan-delivery-result";
import { ServiceSettingsSchema } from "../src/config/service-settings";
import { PUBLICATION_COMMITTER, publicationGitRecording, publicationRecording } from "./publication-recordings";
import { fixtureGit } from "./fixture-git";
import { writeRecordedHostOutput } from "./host-output-recordings";
import { recordedWorkflowHost } from "./host-recordings";
import { API_HEALTH_PATH, ApiReadySchema } from "@idhazh/serve-pipeline-apis/startup";
import { FeedApiStartupFailureSchema, FeedApiStartupSchema } from "../scripts/read-feed-api-startup";
import { HonoServerConfigSchema, loadHonoSettings } from "../../serve-pipeline-apis/src/load-settings";
import { ServerEventDataSchema, serverLogFilename } from "../../serve-pipeline-apis/src/server-evidence";
import { readFeedApiReadiness } from "../scripts/read-feed-api-readiness";
import { captureFeedApiFailure } from "../scripts/capture-feed-api-failure";
import { resolvePublicationCommitter } from "../scripts/resolve-publication-committer";
import { PLANNER_TASK_NAME } from "../scripts/workflow-plan-task";
import { DELIVERY_TASK } from "../scripts/record-planner-delivery";
import { RecordTaskPerformanceResponseSchema } from "@idhazh/task-performance/api";

type Recording = Awaited<ReturnType<typeof publicationGitRecording>>;
const serverEntry = fileURLToPath(new URL("../scripts/serve-feed-apis.ts", import.meta.url));
const requestFor = (f: Recording, paths = f.commit.paths) => ({ runNumber: "700", attempt: 3, paths });
const inputFor = (f: Recording) => ({
  root: f.repository, directory: f.directory, currentRunFiles: JSON.stringify(f.commit.paths), runNumber: "700", attempt: 3,
  gitSha: f.identity.git_sha, job: f.identity.job,
});

async function hostRecording(job?: string) {
  const f = await publicationGitRecording(job);
  try {
    const host = await writeRecordedHostOutput(f.directory, f.identity, f.inputs.ledgerSettings);
    const paths = host.response.files.map(file => file.path);
    return { ...f, host, paths, commit: { ...f.commit, paths } };
  } catch (error) { await f.close(); throw error; }
}

test("Digest finalization appends one verified delivery task after the existing exact metadata batch", async () => {
  const f = await hostRecording(PLANNER_TASK_NAME);
  try {
    for (const name of ["host-fingerprints.json", "host-probes.json", "idhazh.json"]) {
      await copyFile(new URL(`../../../config/${name}`, import.meta.url), join(f.repository, "config", name));
    }
    const configPath = join(f.repository, "config", "hono-server.json");
    const config = HonoServerConfigSchema.parse(await Bun.file(configPath).json());
    const reservation = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
    config.listeners.machine.port = reservation.port!;
    await reservation.stop(true);
    await writeFile(configPath, JSON.stringify(config));
    const finish = () => finalizeRunOutput({ ...inputFor(f), operation: "commit-ledgers", cancelled: false });
    await finish();
    const metadata = MetadataDeliveryResultSchema.parse(await Bun.file(join(f.directory, "delivery-result.json")).json());
    expect(metadata).toMatchObject({ status: "landed", paths: f.paths });
    const retained = join(f.directory, DELIVERY_TASK);
    const recorded = RecordTaskPerformanceResponseSchema.parse(
      await Bun.file(join(retained, "task-performance.json")).json(),
    );
    if (recorded.status !== "written") throw new Error("Expected the actual native Task Performance row");
    expect(recorded.row).toMatchObject({
      run_id: f.identity.run_id, pipeline_name: "digest", task_name: "persist-data", shard: 0,
      outcome: "success", started_at: null, finished_at: null, host_unit_id: null,
    });
    expect(recorded.row.elapsed_ms).toBeGreaterThan(0);
    const path = recorded.files[0].path;
    const remote = (args: string[]) => fixtureGit(f.origin, ["--git-dir", f.origin, ...args]);
    expect(await remote(["rev-parse", "main^"])).toBe(metadata.commit!);
    expect(await remote(["diff-tree", "--no-commit-id", "--name-only", "-r", "main"]))
      .toBe(`state/${path}`);
    expect(await remote(["rev-parse", `main:state/${path}`]))
      .toBe(await fixtureGit(f.repository, ["hash-object", "--no-filters", join(retained, path)]));
    const before = await remote(["rev-parse", "main"]);
    await finish();
    expect(await remote(["rev-parse", "main"])).toBe(before);
  } finally { await f.close(); }
}, 90_000);

async function openApi(f: Recording, writeEvent?: DeliveryEventOutput) {
  const settings = ServiceSettingsSchema.parse(await Bun.file(join(f.repository, "config", "feed-ingest-plan-service.json")).json());
  const identity = SafePersistHttpReadySchema.parse({
    event: "safe_persist_ready", nonce: randomUUID(), pid: process.pid, port: settings.listener.port,
  });
  const app = createSafePersistApp({
    root: f.repository, directory: f.directory, maxBodyBytes: settings.listener.max_body_bytes,
    gitSha: f.identity.git_sha, job: f.identity.job,
    identity, signal: new AbortController().signal,
    ...(writeEvent === undefined ? {} : { writeEvent }),
  });
  const server = Bun.serve({
    hostname: "127.0.0.1", port: settings.listener.port,
    fetch: (request, listener) => app.fetch(request, { beginDelivery: () => listener.timeout(request, 0) }),
  });
  return {
    app, identity, server, base: `http://127.0.0.1:${server.port}${PLANNER_API_PREFIX}`,
    post: (request: unknown, carrier = {}) => fetch(`http://127.0.0.1:${server.port}${PLANNER_API_PREFIX}${DELIVERY_API_PATHS.persistData}`, {
      method: "POST", headers: { "content-type": "application/json", ...carrier }, body: JSON.stringify(request), timeout: false,
    }),
  };
}

async function assertReleased(port: number) {
  const probe = Bun.serve({ hostname: "127.0.0.1", port, fetch: () => new Response() });
  await probe.stop(true);
}

async function waitForHealth(port: number, signal: AbortSignal) {
  while (true) {
    signal.throwIfAborted();
    try {
      const response = await fetch(`http://127.0.0.1:${port}${PLANNER_API_PREFIX}${DELIVERY_API_PATHS.health}`, { signal });
      if (response.status !== 200) throw new Error("Expected safe-persist child health");
      return SafePersistHttpReadySchema.parse((await response.json()).identity);
    } catch (error) {
      if (!(error instanceof Error) || !("code" in error) || !["ECONNREFUSED", "ConnectionRefused"].includes(String(error.code))) throw error;
      await Bun.sleep(10);
    }
  }
}

async function waitForExit(pid: number, signal: AbortSignal) {
  while (true) {
    try { process.kill(pid, 0); }
    catch (error) {
      if (!(error instanceof Error) || !("code" in error) || error.code !== "ESRCH") throw error;
      return;
    }
    signal.throwIfAborted();
    await Bun.sleep(10);
  }
}

test("native completion payloads reuse request, result and operation field validation", () => {
  const request = SafePersistHttpRequestSchema.parse({ runNumber: "700", attempt: 3, paths: ["raw/generated.parquet"] });
  const result = MetadataDeliveryResultSchema.parse({
    status: "landed", commit: "a".repeat(40), files: request.paths.length, paths: request.paths,
  });
  const context = createRootContext({ traceState: "diagnostics=retained" });
  const diagnostic = createDeliveryCompletionEvent({
    runNumber: request.runNumber, attempt: request.attempt, result, context,
  }).data;
  expect(DeliveryCompletionDiagnosticSchema.parse(diagnostic)).toEqual(diagnostic);
  for (const invalid of [
    { run_id: 700 }, { run_id: "2026-11-05-700" }, { attempt: 0 }, { attempt: 1.5 },
    { status: "completed" }, { commit: "A".repeat(40) }, { commit: "a".repeat(39) }, { commit: "a".repeat(65) },
    { files: -1 }, { files: 1.5 }, { files: 2 }, { context: undefined }, { context: null },
    { context: { ...context, links: undefined } }, { context: { ...context, spanId: "0".repeat(16) } },
    { context: { ...context, parentSpanId: context.spanId } }, { context: { ...context, traceState: "invalid" } },
    { paths: ["../outside.parquet"] }, { pid: process.pid }, { headers: { authorization: "PRIVATE_HEADER" } },
  ]) expect(DeliveryCompletionDiagnosticSchema.safeParse({ ...diagnostic, ...invalid }).success).toBe(false);
  expect(DeliveryCompletionDiagnosticSchema.shape.status).toBe(MetadataDeliveryResultSchema.shape.status);
  expect(DeliveryCompletionDiagnosticSchema.shape.commit).toBe(MetadataDeliveryResultSchema.shape.commit);
  expect(DeliveryCompletionDiagnosticSchema.shape.files).toBe(MetadataDeliveryResultSchema.shape.files);
  expect(DeliveryCompletionDiagnosticSchema.shape.run_id).toBe(SafePersistHttpRequestSchema.shape.runNumber);
  expect(DeliveryCompletionDiagnosticSchema.shape.attempt).toBe(SafePersistHttpRequestSchema.shape.attempt);
});

test("HTTP delivery lands exact remote bytes and repeats without changing completed collection or the caller checkout", async () => {
  const f = await publicationRecording();
  const api = await openApi(f);
  try {
    const request = (suffix: string, method: string) => new Request(`http://127.0.0.1${PLANNER_API_PREFIX}${suffix}`, {
      method, ...(method === "GET" ? {} : { body: "{}" }),
    });
    const health = await api.app.fetch(request(DELIVERY_API_PATHS.health, "GET"));
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ identity: api.identity });
    for (const suffix of [
      "/health", "/safe-persist-data", ...Object.values(PLANNER_API_PATHS),
      `${DELIVERY_API_PATHS.health}/`, `${DELIVERY_API_PATHS.persistData}/`,
    ]) {
      for (const method of ["GET", "POST"]) {
        const response = await api.app.fetch(request(suffix, method));
        expect(response.status, `${method} ${suffix}`).toBe(404);
        expect(response.headers.get("Location")).toBeNull();
      }
    }
    expect((await api.app.fetch(request(DELIVERY_API_PATHS.health, "POST"))).status).toBe(404);
    expect((await api.app.fetch(request(DELIVERY_API_PATHS.persistData, "GET"))).status).toBe(404);
    const index = await readFile(join(f.repository, ".git", "index"));
    const responseBefore = await readFile(join(f.directory, "response.json"));
    const selectedBefore = await readFile(join(f.repository, f.summary.selected_articles_artifact!));
    const response = await api.post(requestFor(f));
    expect(response.status).toBe(200);
    const result = MetadataDeliveryResultSchema.parse(await response.json());
    expect(result).toMatchObject({ status: "landed", files: f.paths.length, paths: f.paths });
    expect(await fixtureGit(f.origin, ["--git-dir", f.origin, "rev-parse", "main"])).toBe(result.commit!);
    expect((await fixtureGit(f.origin, ["--git-dir", f.origin,
      "diff-tree", "--no-commit-id", "--name-only", "-r", "main"])).split("\n").sort())
      .toEqual(f.paths.map(path => `state/${path}`).sort());
    expect(await fixtureGit(f.origin, ["--git-dir", f.origin,
      "rev-parse", ...f.paths.map(path => `main:state/${path}`)]))
      .toBe(await fixtureGit(f.repository, ["hash-object", "--no-filters",
        ...f.paths.map(path => join(f.directory, "state", path))]));
    const identity = `${PUBLICATION_COMMITTER.name} <${PUBLICATION_COMMITTER.email}>`;
    expect(await fixtureGit(f.origin, ["--git-dir", f.origin, "log", "-1", "--format=%an <%ae>|%cn <%ce>"]))
      .toBe(`${identity}|${identity}`);
    const repeated = await api.post(requestFor(f));
    expect(repeated.status).toBe(200);
    expect(MetadataDeliveryResultSchema.parse(await repeated.json())).toEqual({
      ...result, status: "already-on-main",
    });
    expect(await fixtureGit(f.origin, ["--git-dir", f.origin, "rev-parse", "main"])).toBe(result.commit!);
    expect(await fixtureGit(f.repository, ["rev-parse", "HEAD"])).toBe(f.head);
    expect(await readFile(join(f.repository, ".git", "index"))).toEqual(index);
    expect(await readFile(join(f.directory, "response.json"))).toEqual(responseBefore);
    expect(await readFile(join(f.repository, f.summary.selected_articles_artifact!))).toEqual(selectedBefore);
    expect((await fetch(`${api.base}${PLANNER_API_PATHS.plan}`, { method: "POST", body: "{}" })).status).toBe(404);
  } finally { await api.server.stop(true); await f.close(); }
});

test("planner commit identity errors describe the config without exposing its contents", async () => {
  const root = await mkdtemp(join(tmpdir(), "planner-identity-"));
  try {
    await expect(resolvePublicationCommitter(root)).rejects.toThrow(/^config\/data-delivery\.json is missing$/);
    await mkdir(join(root, "config"));
    const path = join(root, "config", "data-delivery.json");
    for (const invalid of [
      "private-malformed-value",
      JSON.stringify({ ...PUBLICATION_COMMITTER, email: "private-invalid-email" }),
      JSON.stringify({ ...PUBLICATION_COMMITTER, name: "<private-invalid-name>" }),
    ]) {
      await writeFile(path, invalid);
      await expect(resolvePublicationCommitter(root)).rejects.toThrow(
        /^config\/data-delivery\.json is invalid: expected only a single-line name and a valid email$/,
      );
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("two actual delivery request operations survive native stderr, the completion relay and mirror readback", async () => {
  const f = await hostRecording();
  const settings = ServiceSettingsSchema.parse(await Bun.file(join(f.repository, "config", "feed-ingest-plan-service.json")).json());
  const run = {
    run_id: "999", attempt: 9, started_at: "2026-11-05T00:00:00Z",
    context: createRootContext({ traceState: "supervision=retained" }),
  };
  const startup = FeedApiStartupSchema.parse({
    group: "delivery", server: await loadHonoSettings(f.repository, "delivery"),
    directory: relative(f.repository, f.directory).replaceAll("\\", "/"), run,
    delivery: {
      nonce: randomUUID(), settings, output_root: relative(f.repository, f.directory).replaceAll("\\", "/"),
      git_sha: f.identity.git_sha, job: f.identity.job,
    },
  });
  const child = Bun.spawn([process.execPath, serverEntry], {
    cwd: f.repository, stdin: "pipe", stdout: "pipe", stderr: "pipe",
  });
  const outputRead = new Response(child.stdout).text();
  const errorsRead = new Response(child.stderr).text();
  try {
    child.stdin.write(`${JSON.stringify(startup)}\n`);
    await child.stdin.flush();
    const ready = await waitForHealth(settings.listener.port, AbortSignal.timeout(startup.server.supervision.readiness_timeout_ms));
    expect(ready.pid).toBe(child.pid);
    const origin = `http://${startup.server.hostname}:${ready.port}`;
    const message = ApiReadySchema.parse((await (await fetch(`${origin}${API_HEALTH_PATH}`)).json()).identity);
    const readiness = {
      message, pid: child.pid, startup, kind: "SAFE_PERSIST" as const,
      signal: AbortSignal.timeout(startup.server.supervision.readiness_timeout_ms),
      failure: captureFeedApiFailure({ operation: "commit-ledgers" }),
    };
    expect(await readFeedApiReadiness(readiness)).toEqual({ origin, identity: message });
    for (const overrides of [
      { nonce: randomUUID() }, { pid: child.pid + 1 },
      { port: ready.port === 65535 ? ready.port - 1 : ready.port + 1 },
      { group: "planning", modules: ["planning"] }, { enabled: false },
    ]) {
      await expect(readFeedApiReadiness({ ...readiness, message: ApiReadySchema.parse({ ...message, ...overrides }) }))
        .rejects.toMatchObject({ code: "SAFE_PERSIST_READY_IDENTITY" });
    }
    expect((await fetch(`${origin}${PLANNER_API_PREFIX}/health`)).status).toBe(404);
    expect((await fetch(`${origin}${PLANNER_API_PREFIX}${PLANNER_API_PATHS.health}`)).status).toBe(404);
    const callers = [
      createRootContext({ traceState: "request=first" }), createRootContext({ traceState: "request=second" }),
    ];
    async function post(request: SafePersistHttpRequest, caller: typeof callers[number]) {
      const response = await fetch(`http://127.0.0.1:${ready.port}${PLANNER_API_PREFIX}${DELIVERY_API_PATHS.persistData}`, {
        method: "POST", headers: { "content-type": "application/json", ...writeTraceContext(caller) },
        body: JSON.stringify(request), timeout: false,
      });
      expect(response.status).toBe(200);
      const result = MetadataDeliveryResultSchema.parse(await response.json());
      expect(result.paths).toEqual(request.paths);
      expect(await Bun.file(join(f.directory, "delivery-result.json")).json()).toEqual(result);
      return result;
    }
    const firstRequest = requestFor(f, f.paths);
    const firstResult = await post(firstRequest, callers[0]!);
    const secondRequest = SafePersistHttpRequestSchema.parse(firstRequest);
    const secondResult = await post(secondRequest, callers[1]!);
    expect(firstResult.status).toBe("landed");
    expect(secondResult).toEqual({ ...firstResult, status: "already-on-main" });
    expect(await fixtureGit(f.origin, ["--git-dir", f.origin, "rev-parse", "main"])).toBe(secondResult.commit!);
    child.stdin.end();
    expect(await child.exited).toBe(0);
    ApiReadySchema.parse(JSON.parse(await outputRead));
    const nativeText = await errorsRead;
    const nativeLines = nativeText.trim().split("\n");
    const diagnostics = nativeLines.map(line => JSON.parse(line)).filter(event => event.type !== "api_request_completed")
      .map(event => readDeliveryEvent(event))
      .flatMap(event => event.type === "safe_persist_http_completed"
        ? [{ ...event, data: DeliveryCompletionDiagnosticSchema.parse(event.data) }] : []);
    expect(diagnostics).toHaveLength(2);
    expect(diagnostics[0]!.data.context.spanId).not.toBe(diagnostics[1]!.data.context.spanId);
    const mirror = Bun.spawn([process.execPath, fileURLToPath(new URL(
      "./write-feed-api-events.ts", import.meta.url,
    ))], {
      stdin: new Blob([JSON.stringify({ directory: f.directory, run, source: PIPELINE_API_EVENT_SOURCE,
        group: "delivery", module_lines: nativeLines })]), stdout: "pipe", stderr: "pipe",
    });
    const [output, emittedText, code] = await Promise.all([
      new Response(mirror.stdout).text(), new Response(mirror.stderr).text(), mirror.exited,
    ]);
    expect(code, emittedText).toBe(0);
    expect(JSON.parse(output)).toEqual({ available: true, filename: serverLogFilename("delivery", run) });
    const readbackText = await readFile(join(f.directory, serverLogFilename("delivery", run)), "utf8");
    expect(readbackText).toBe(emittedText);
    const events = readbackText.trim().split("\n").map(line => JSON.parse(line));
    const completions = events.filter(event => event.type === "safe_persist_http_completed")
      .map(event => readCloudEvent(event, value => DeliveryCompletionDiagnosticSchema.parse(value)));
    expect(completions).toHaveLength(2);
    expect(completions).toEqual(diagnostics);
    const requests = [firstRequest, secondRequest];
    const results = [firstResult, secondResult];
    for (const [index, diagnostic] of diagnostics.entries()) {
      const request = requests[index]!;
      const result = results[index]!;
      const caller = callers[index]!;
      const context = diagnostic.data.context;
      expect(context).toEqual({
        traceId: caller.traceId, spanId: context.spanId, parentSpanId: caller.spanId,
        links: [], traceState: caller.traceState,
      });
      expect(context.spanId).not.toBe(caller.spanId);
      expect(context.spanId).not.toBe(run.context.spanId);
      expect(completions[index]!.data).toEqual({
        server_name: "hono-server", group: "delivery", phase: "operation_completed",
        run_id: request.runNumber, attempt: request.attempt,
        status: result.status, commit: result.commit, files: result.files, paths: result.paths, context,
        severity: "info", duration_ms: null, exit_code: null, code: null,
      });
      expect(completions[index]).toMatchObject({ source: "/services/data-delivery", ...writeTraceContext(context) });
    }
    const lifecycle = events.filter(event => event.type === "hono.server")
      .map(event => readCloudEvent(event, value => ServerEventDataSchema.parse(value)));
    expect(lifecycle.map(event => event.data.phase)).toEqual(["starting", "ready", "stopped"]);
    for (const event of lifecycle) {
      expect(event.source).toBe("/services/serve-pipeline-apis");
      expect(event.traceparent).toBe(lifecycle[0]!.traceparent);
      expect(event.traceparent).toContain(`-${run.context.traceId}-`);
      expect(event.tracestate).toBe(run.context.traceState);
      expect(completions.every(completion => completion.traceparent !== event.traceparent)).toBe(true);
    }
    expect(emittedText).not.toContain('"pid"');
    await assertReleased(settings.listener.port);
  } finally {
    if (child.exitCode === null) { child.kill("SIGKILL"); await child.exited; }
    await Promise.all([outputRead, errorsRead]);
    await f.close();
  }
});

test("HTTP rejects malformed controls and retains the adapter's existing identity and completed-path checks", async () => {
  const f = await publicationRecording();
  const events: DeliveryEvent[] = [];
  const parent = createRootContext({ traceState: "delivery=receiving" });
  const api = await openApi(f, event => { events.push(event); });
  async function checkFailure(response: Response, status: number, before: number) {
    expect(response.status).toBe(status);
    const body = PlannerErrorResponseSchema.parse(await response.json());
    expect(events).toHaveLength(before + 1);
    const event = readDeliveryEvent(events.at(-1));
    expect(event).toMatchObject({
      source: "/services/data-delivery", type: "safe_persist_http_failed", data: { code: body.code },
    });
    const operation = readTraceContext({ traceparent: event.traceparent, tracestate: event.tracestate });
    expect(operation).toMatchObject({ traceId: parent.traceId, traceState: parent.traceState });
    expect(operation?.spanId).not.toBe(parent.spanId);
  }
  try {
    for (const controls of [
      { repository: "outside" }, { sourceRoot: "outside" }, { directory: "outside" },
      { permittedPaths: ["state"] }, { destination: { kind: "git", repository: "outside" } },
      { committer: { name: "Fixture", email: "fixture@example.test" } }, { retry: {} }, { message: "Other commit" },
      { article_text: "Not a delivery control" }, { job: "plan-feed-ingestion" },
    ]) {
      const before = events.length;
      await checkFailure(await api.post({ ...requestFor(f), ...controls }, writeTraceContext(parent)), 400, before);
    }
    const before = events.length;
    await checkFailure(await fetch(`${api.base}${DELIVERY_API_PATHS.persistData}`, {
      method: "POST", headers: { "content-type": "application/json", ...writeTraceContext(parent) }, body: "{",
    }), 400, before);
    expect(await Bun.file(join(f.directory, "delivery-result.json")).exists()).toBe(false);
    for (const request of [
      { ...requestFor(f), runNumber: "701" }, { ...requestFor(f), attempt: 4 },
      { ...requestFor(f), paths: f.paths.slice(1) },
      { ...requestFor(f), paths: ["raw/unregistered/2026/10/21/file.parquet"] },
    ]) {
      const before = events.length;
      await checkFailure(await api.post(request, writeTraceContext(parent)), 500, before);
      expect(MetadataDeliveryResultSchema.parse(await Bun.file(join(f.directory, "delivery-result.json")).json()).status).toBe("failed");
    }
    expect(await fixtureGit(f.origin, ["--git-dir", f.origin, "rev-parse", "main"])).toBe(f.head);
  } finally { await api.server.stop(true); await f.close(); }
});

test("the delivery child delivers a completed host file only for its private workflow job", async () => {
  const f = await publicationGitRecording();
  try {
    const job = "plan-feed-ingestion";
    const host = await recordedWorkflowHost(f.directory, { ...f.identity, job });
    const paths = host.response.files.map(file => file.path);
    const input = { ...inputFor(f), currentRunFiles: JSON.stringify(paths) };
    expect(await Bun.file(join(f.directory, "response.json")).exists()).toBe(false);
    expect(await Bun.file(join(f.repository, "config", "sources.json")).exists()).toBe(false);
    await expect(deliverWorkflowMetadataHttp(input)).rejects.toThrow();
    expect(await fixtureGit(f.origin, ["--git-dir", f.origin, "rev-parse", "main"])).toBe(f.head);
    expect(await Bun.file(join(f.directory, "delivery-result.json")).json())
      .toEqual({ status: "failed", commit: null, files: paths.length, paths });
    const result = await deliverWorkflowMetadataHttp({ ...input, job });
    expect(result).toMatchObject({ status: "landed", paths, files: paths.length });
    expect((await fixtureGit(f.origin, ["--git-dir", f.origin,
      "diff-tree", "--no-commit-id", "--name-only", "-r", "main"])).split("\n"))
      .toEqual(paths.map(path => `state/${path}`));
    await assertReleased(f.inputs.settings.listener.port);
  } finally { await f.close(); }
});

test("an occupied port cannot reuse an earlier successful receipt or stop another listener", async () => {
  const f = await hostRecording();
  try {
    const delivered = await deliverWorkflowMetadataHttp(inputFor(f));
    let requests = 0;
    const occupied = Bun.serve({
      hostname: "127.0.0.1", port: f.inputs.settings.listener.port,
      fetch() { requests++; return new Response("Unrelated listener"); },
    });
    try {
      await expect(deliverWorkflowMetadataHttp(inputFor(f))).rejects.toMatchObject({ code: "SAFE_PERSIST_BIND_FAILED" });
      expect(requests).toBe(0);
      expect((await fetch(`http://127.0.0.1:${occupied.port}`)).status).toBe(200);
      expect(MetadataDeliveryResultSchema.parse(await Bun.file(join(f.directory, "delivery-result.json")).json()))
        .toEqual({ status: "failed", commit: null, files: f.paths.length, paths: f.paths });
    } finally { await occupied.stop(true); }
    expect(await fixtureGit(f.origin, ["--git-dir", f.origin, "rev-parse", "main"])).toBe(delivered.commit!);
    await assertReleased(f.inputs.settings.listener.port);
  } finally { await f.close(); }
});

test("expired delivery readiness reaps the child without starting Git delivery", async () => {
  const f = await publicationGitRecording();
  try {
    const path = join(f.repository, "config", "hono-server.json");
    const settings = HonoServerConfigSchema.parse(await Bun.file(path).json());
    settings.supervision.readiness_timeout_ms = 1;
    await writeFile(path, JSON.stringify(settings));
    await expect(deliverWorkflowMetadataHttp(inputFor(f))).rejects.toThrow("SAFE_PERSIST_READY_TIMEOUT");
    expect(await fixtureGit(f.origin, ["--git-dir", f.origin, "rev-parse", "main"])).toBe(f.head);
    await assertReleased(f.inputs.settings.listener.port);
  } finally { await f.close(); }
});

test("cancelled HTTP startup creates no Git delivery and leaves no listener", async () => {
  const f = await publicationGitRecording();
  try {
    const cancellation = new AbortController();
    const observations: unknown[] = [];
    cancellation.abort(new Error("Recorded delivery cancellation"));
    await expect(deliverWorkflowMetadataHttp(inputFor(f), { signal: cancellation.signal, observe: timing => observations.push(timing) }))
      .rejects.toMatchObject({ failure: { safe_cause: "cancelled" } });
    expect(observations).toEqual([]);
    expect(await fixtureGit(f.origin, ["--git-dir", f.origin, "rev-parse", "main"])).toBe(f.head);
    expect(MetadataDeliveryResultSchema.parse(await Bun.file(join(f.directory, "delivery-result.json")).json()).status).toBe("failed");
    await assertReleased(f.inputs.settings.listener.port);
  } finally { await f.close(); }
});

test("cancellation during a real refused Git push reaps the delivery child and preserves finalization recovery", async () => {
  const f = await hostRecording();
  const cancellation = new AbortController();
  let pending: ReturnType<typeof finalizeRunOutput> | undefined;
  let gitPid: number | undefined;
  try {
    const settingsPath = join(f.repository, "config", "hono-server.json");
    const listener = await loadHonoSettings(f.repository, "delivery");
    listener.supervision.shutdown_timeout_ms = 200;
    const config = HonoServerConfigSchema.parse(await Bun.file(settingsPath).json());
    config.supervision = listener.supervision;
    await writeFile(settingsPath, JSON.stringify(config));
    await writeFile(join(f.repository, "config", "feed-ingest-plan.json"), JSON.stringify(f.inputs.harvest.config));
    const retryPath = join(f.repository, "config", "push-retry.json");
    const retry = await Bun.file(retryPath).json();
    retry.deadline_seconds.default = 10;
    await writeFile(retryPath, JSON.stringify(retry));
    const marker = join(f.repository, ".git", "delivery-hook-started");
    await writeFile(join(f.repository, ".git", "hooks", "pre-push"), [
      "#!/bin/sh", "set -eu", 'printf \'%s\' "$PPID" > .git/delivery-hook-started',
      "sleep 2", "exit 1", "",
    ].join("\n"), { mode: 0o755 });
    pending = finalizeRunOutput({
      ...inputFor(f), cancelled: false, signal: cancellation.signal, runId: f.identity.run_id,
      outputPath: join(f.directory, "outputs"), summaryPath: join(f.directory, "summary.md"),
    });
    void pending.catch(() => {});
    const deadline = AbortSignal.timeout(listener.supervision.readiness_timeout_ms);
    const ready = await waitForHealth(listener.port, deadline);
    while (!await Bun.file(marker).exists()) {
      deadline.throwIfAborted();
      await Bun.sleep(10);
    }
    gitPid = Number(await Bun.file(marker).text());
    expect(Number.isSafeInteger(gitPid) && gitPid > 0).toBe(true);
    cancellation.abort(new Error("Recorded cancellation during delivery"));
    await expect(pending).rejects.toThrow("Run finalization failed");
    expect(() => process.kill(ready.pid, 0)).toThrow();
    await assertReleased(listener.port);
    await waitForExit(gitPid, AbortSignal.timeout(5000));
    expect(await fixtureGit(f.origin, ["--git-dir", f.origin, "rev-parse", "main"])).toBe(f.head);
    expect(MetadataDeliveryResultSchema.parse(await Bun.file(join(f.directory, "delivery-result.json")).json()).status).toBe("failed");
    expect(await Bun.file(join(f.directory, "artifacts", "feed-ingest-report-2026-10-21-700.md")).exists()).toBe(true);
    expect(await Bun.file(join(f.directory, "artifacts", "uncommitted-metadata-700-3", "current-run-files.json")).json())
      .toEqual(f.paths);
    expect(await readFile(join(f.directory, "outputs"), "utf8")).toContain("artifact_directory<<");
  } finally {
    cancellation.abort();
    await pending?.catch(() => {});
    if (gitPid !== undefined) await waitForExit(gitPid, AbortSignal.timeout(5000));
    await f.close();
  }
});

test("the real delivery server exits on invalid startup and on its supervisor's pipe closure", async () => {
  const f = await publicationGitRecording();
  try {
    const settings = ServiceSettingsSchema.parse(await Bun.file(join(f.repository, "config", "feed-ingest-plan-service.json")).json());
    const delivery = SafePersistHttpStartupSchema.parse({
      nonce: randomUUID(), settings, output_root: relative(f.repository, f.directory).replaceAll("\\", "/"),
      git_sha: f.identity.git_sha, job: f.identity.job,
    });
    const listener = await loadHonoSettings(f.repository, "delivery");
    const startup = FeedApiStartupSchema.parse({
      group: "delivery", delivery, server: listener,
      directory: relative(f.repository, f.directory).replaceAll("\\", "/"),
      run: { run_id: "700", attempt: 3, started_at: "2026-10-21T23:59:59Z", context: createRootContext() },
    });
    const invalid = Bun.spawn([process.execPath, serverEntry], {
      cwd: f.repository, stdin: "pipe", stdout: "pipe", stderr: "pipe",
    });
    invalid.stdin.write(`${JSON.stringify({ ...startup, extra: true })}\n`);
    await invalid.stdin.flush();
    const [output, , code] = await Promise.all([
      new Response(invalid.stdout).text(), new Response(invalid.stderr).text(), invalid.exited,
    ]);
    expect(code).toBe(2);
    expect(FeedApiStartupFailureSchema.parse(JSON.parse(output)).code).toBe("TYPESCRIPT_API_STARTUP_FAILED");
    expect(() => process.kill(invalid.pid, 0)).toThrow();
    await assertReleased(settings.listener.port);

    const child = Bun.spawn([process.execPath, serverEntry], {
      cwd: f.repository, stdin: "pipe", stdout: "pipe", stderr: "pipe",
    });
    const outputRead = new Response(child.stdout).text();
    const errorsRead = new Response(child.stderr).text();
    try {
      child.stdin.write(`${JSON.stringify(startup)}\n`);
      await child.stdin.flush();
      const ready = await waitForHealth(listener.port, AbortSignal.timeout(listener.supervision.readiness_timeout_ms));
      expect(ready).toMatchObject({ nonce: delivery.nonce, pid: child.pid });
      expect(ready.pid).not.toBe(process.pid);
      child.stdin.end();
      expect(await child.exited).toBe(0);
      expect(ApiReadySchema.parse(JSON.parse(await outputRead))).toMatchObject({ nonce: ready.nonce, pid: ready.pid, group: "delivery" });
      // The server says nothing but one line for each request it answered.
      expect((await errorsRead).split("\n").filter(line => line !== "").map(line => JSON.parse(line).type)
        .filter(type => type !== "api_request_completed")).toEqual([]);
      expect(() => process.kill(child.pid, 0)).toThrow();
      await assertReleased(settings.listener.port);
    } finally {
      if (child.exitCode === null) { child.kill("SIGKILL"); await child.exited; }
      await Promise.all([outputRead, errorsRead]);
    }
  } finally { await f.close(); }
});
