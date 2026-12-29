/** Does a real Gardener child over loopback serve only its owner, one command, only the routes of its own role, and only its committed address? */
import { afterAll, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRootContext, readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import { createServerEvidenceSchema, serverEvidenceFilename, serverLogFilename } from "@idhazh/serve-pipeline-apis/evidence";
import { readApiReadiness } from "@idhazh/serve-pipeline-apis/readiness";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { superviseApiTask } from "@idhazh/serve-pipeline-apis/supervisor";
import { z } from "zod";
import { captureGardenerFailure, GardenerTaskError } from "../src/capture-gardener-failure";
import { loadGardenerDiagnosticDecoder } from "../src/decode-gardener-diagnostic";
import {
  GARDENER_LEASE_BYTES, GARDENER_LEASE_HEADER, GARDENER_ROLE_ROUTES, GARDENER_ROUTES, GARDENER_SCHEMA_VERSION,
  GardenerHealthSchema, GardenerRefusalSchema,
} from "../src/declare-gardener-protocol";
import { PlanGardenerShardsResultSchema } from "../src/declare-plan-gardener-shards";
import { planGardenerShards } from "../src/plan-gardener-shards";
import { readGardenerDeclarations } from "../src/read-gardener-declarations";
import { readGardenerServiceSettings } from "../src/read-gardener-service-settings";
import { GardenerListenerStartupSchema, readGardenerApiIdentity } from "../src/read-gardener-startup";
import { superviseGardenerTask } from "../src/supervise-gardener-task";
import { buildDeclaration, writeGarden } from "./build-gardener-config";
import { findFreePort, makeCheckoutRoot, removeCheckoutRoots, REVISION, writeServiceConfig } from "./build-gardener-service";

afterAll(removeCheckoutRoots);

const decodeGardenerDiagnostic = await loadGardenerDiagnosticDecoder();
const DIRECTORY = "backend/var/gardener/plan";
const PLAN_PATH = GARDENER_ROUTES["plan-gardener-shards"].path;
const HEALTH_PATH = GARDENER_ROUTES["get-gardener-health"].path;
const SCHEMA_PATH = GARDENER_ROUTES["get-gardener-schema"].path;
const DISPATCH = { event: "schedule", telemetry_proof: false, force: false };

test("a plan-role child serves its owner one command and nothing of another job, and stops clean", async () => {
  const root = await makeCheckoutRoot();
  const { port } = await writeServiceConfig(root);
  const config = join(root, "config");
  await writeGarden(config, 2, {
    traces: buildDeclaration("retention"), seen: buildDeclaration("retention", "active", { owns: ["state/other"] }),
    "compact-gardener": buildDeclaration("compaction"),
  });
  const server = await loadHonoSettings(root, "gardener");
  const settings = await readGardenerServiceSettings(root);
  const run = { run_id: "17", attempt: 1, started_at: new Date().toISOString(), context: createRootContext() };
  const lease = randomBytes(GARDENER_LEASE_BYTES).toString("hex");
  const startup = GardenerListenerStartupSchema.parse({
    group: "gardener", role: "plan", nonce: randomUUID(), server, directory: DIRECTORY, revision: REVISION,
    today: "2026-12-21", writesAllowed: false, control: null, run, lease,
  });
  const failure = captureGardenerFailure();
  const command = JSON.stringify({ dispatch: DISPATCH });

  await superviseApiTask({
    root, startup, kind: "TYPESCRIPT_API", failure, supervision: server.supervision, maxControlBytes: settings.max_response_bytes,
    serverEntry: fileURLToPath(new URL("../src/serve-gardener.ts", import.meta.url)),
    evidenceSchema: createServerEvidenceSchema(z.never()),
    decodeDiagnostic: raw => decodeGardenerDiagnostic(raw, run.context),
    ready: (message, pid, signal) => readApiReadiness({
      message, signal, server, kind: "TYPESCRIPT_API", failure, context: run.context, expected: readGardenerApiIdentity(startup, pid),
    }),
    async request(origin, signal, identity) {
      const leased = { ...writeTraceContext(run.context), [GARDENER_LEASE_HEADER]: lease };
      const get = (path: string, headers: Record<string, string> = leased) => fetch(new URL(path, origin), { headers, signal });
      const send = (method: string, path: string, body: string, headers: Record<string, string> = leased) => fetch(new URL(path, origin), {
        method, body, headers: { "Content-Type": "application/json", ...headers }, signal,
      });
      const refusedAs = async (response: Response, status: number) => {
        expect(response.status).toBe(status);
        expect(response.headers.get("cache-control")).toBe("no-store");
        expect(GardenerRefusalSchema.parse(await response.json())).toEqual({ version: GARDENER_SCHEMA_VERSION, status: "refused", code: "INPUT" });
      };
      const health = async () => GardenerHealthSchema.parse(await (await get(HEALTH_PATH)).json());

      // The readiness identity is this child: the one gardener module, the observed process and the startup's nonce.
      expect(identity).toEqual(readGardenerApiIdentity(startup, identity.pid));
      expect(identity).toMatchObject({ group: "gardener", modules: ["gardener"], port });
      expect(await health()).toEqual({ version: GARDENER_SCHEMA_VERSION, status: "ready", role: "plan", pid: identity.pid, command_accepted: false });

      // Admission: only the lease holder is heard, before any route is looked at.
      await refusedAs(await send("POST", PLAN_PATH, command, {}), 403);
      await refusedAs(await send("POST", PLAN_PATH, command, { [GARDENER_LEASE_HEADER]: randomBytes(GARDENER_LEASE_BYTES).toString("hex") }), 403);
      await refusedAs(await send("POST", PLAN_PATH, command, { [GARDENER_LEASE_HEADER]: lease.slice(1) }), 403);
      await refusedAs(await send("POST", PLAN_PATH, command, { ...leased, Origin: "http://127.0.0.1" }), 403);
      await refusedAs(await get(HEALTH_PATH, {}), 403);

      // Routing is exact, and a role is served only its own routes: another job's work is a 404 even though it is declared.
      await refusedAs(await send("POST", `${PLAN_PATH}?force=true`, command), 404);
      await refusedAs(await send("POST", `${PLAN_PATH}/`, command), 404);
      await refusedAs(await get("/api/2026-12-29/get-nothing"), 404);
      for (const name of ["run-gardener-shard", "publish-gardener-fingerprints", "squash-main-history", "get-main-history-squash-due"] as const) {
        const { method, path } = GARDENER_ROUTES[name];
        expect(GARDENER_ROLE_ROUTES.plan).not.toContain(name);
        await refusedAs(method === "GET" ? await get(path) : await send(method, path, command), 404);
      }
      const wrongMethod = await get(PLAN_PATH);
      expect(wrongMethod.headers.get("allow")).toBe("POST");
      await refusedAs(wrongMethod, 405);
      const wrongHealth = await send("POST", HEALTH_PATH, command);
      expect(wrongHealth.headers.get("allow")).toBe("GET");
      await refusedAs(wrongHealth, 405);
      await refusedAs(await send("POST", SCHEMA_PATH, command), 405);

      // The schema describes this role's routes and no other, derived from the contracts, and holds no secret.
      const schemaResponse = await get(SCHEMA_PATH);
      expect(schemaResponse.status).toBe(200);
      expect(schemaResponse.headers.get("cache-control")).toBe("no-store");
      const schemaText = await schemaResponse.text();
      expect(Object.keys(JSON.parse(schemaText).paths).sort()).toEqual([HEALTH_PATH, PLAN_PATH, SCHEMA_PATH].sort());
      expect(Object.keys(JSON.parse(schemaText).components.schemas).sort()).toEqual([
        "GardenerHealth", "GardenerRefusal", "PlanGardenerShardsRequest", "PlanGardenerShardsResult",
      ]);
      // A refusal names the declaration of a refused config only when its code is CONFIG_REFUSED, and then it always does.
      const refusalMembers: { properties: Record<string, { properties?: Record<string, unknown>; const?: string }>; required: string[] }[] = JSON.parse(schemaText).components.schemas.GardenerRefusal.oneOf;
      const configMember = refusalMembers.find(member => member.properties.code?.const === "CONFIG_REFUSED");
      expect(Object.keys(configMember?.properties.declaration?.properties ?? {}).sort()).toEqual(["file", "rule"]);
      expect(configMember?.required).toContain("declaration");
      expect(refusalMembers.filter(member => "declaration" in member.properties)).toHaveLength(1);
      expect(schemaText).not.toContain(lease);

      // A body that cannot be read leaves the command unused: too large, not JSON, or not declared as JSON.
      expect((await send("POST", PLAN_PATH, " ".repeat(settings.max_request_bytes + 1))).status).toBe(413);
      await refusedAs(await send("POST", PLAN_PATH, "{"), 422);
      await refusedAs(await send("POST", PLAN_PATH, command, { ...leased, "Content-Type": "text/plain" }), 422);
      expect((await health()).command_accepted).toBe(false);

      // The one command is answered with the plan the pure planner makes, on the same trace as the owner's.
      const answered = await send("POST", PLAN_PATH, command);
      expect(answered.status).toBe(200);
      expect(answered.headers.get("cache-control")).toBe("no-store");
      expect(readTraceContext({ traceparent: answered.headers.get("traceparent") ?? undefined })?.traceId).toBe(run.context.traceId);
      expect(PlanGardenerShardsResultSchema.parse(await answered.json())).toEqual({
        version: GARDENER_SCHEMA_VERSION, status: "planned",
        ...planGardenerShards(await readGardenerDeclarations(config), DISPATCH),
      });

      // A second command is refused even though it is the same one.
      expect((await health()).command_accepted).toBe(true);
      await refusedAs(await send("POST", PLAN_PATH, command), 409);
    },
  });

  // The owner's evidence says the child was ready, was stopped clean and was never given up on.
  const evidence = createServerEvidenceSchema(z.never()).parse(
    JSON.parse(await readFile(join(root, DIRECTORY, serverEvidenceFilename("gardener")), "utf8")),
  );
  expect(evidence).toMatchObject({
    group: "gardener", run_id: "17", attempt: 1, startup: "ready", shutdown: "stopped", exit_code: 0,
    error_code: null, cleanup_error_code: null, listener: { hostname: "127.0.0.1", port },
  });
  // Every refusal the child wrote is in the owner's log as one lifecycle event, and the log holds the whole lifecycle.
  const logged = (await readFile(join(root, DIRECTORY, serverLogFilename("gardener", run)), "utf8")).trim().split("\n")
    .map(line => JSON.parse(line) as { type: string; data: { phase: string; severity: string; code: string | null } });
  const events = logged.filter(event => event.type !== "api_request_completed");
  expect(events.every(event => event.type === "hono.server")).toBe(true);
  expect(events.map(event => event.data.phase)).toEqual(expect.arrayContaining(["starting", "ready", "stopping", "stopped", "module_failed"]));
  expect(events.filter(event => event.data.phase === "module_failed").every(event => event.data.code === "GARDENER_REFUSED_INPUT" && event.data.severity === "warning")).toBe(true);
  await expect(fetch(`http://127.0.0.1:${port}${HEALTH_PATH}`, { signal: AbortSignal.timeout(server.supervision.forced_exit_timeout_ms) }))
    .rejects.toBeInstanceOf(Error);
}, 300_000);

test("a child started on an address the committed listener map does not declare refuses to serve, and the owner records it", async () => {
  const root = await makeCheckoutRoot();
  const { port } = await writeServiceConfig(root);
  await writeGarden(join(root, "config"), 2, { traces: buildDeclaration("retention") });
  const committed = await loadHonoSettings(root, "gardener");
  const told = await findFreePort();
  const run = { run_id: "18", attempt: 1, started_at: new Date().toISOString(), context: createRootContext() };

  const owner = await superviseGardenerTask({
    root, settings: await readGardenerServiceSettings(root), signal: AbortSignal.timeout(committed.supervision.readiness_timeout_ms),
    startup: {
      group: "gardener", role: "plan", server: { ...committed, port: told }, directory: DIRECTORY, revision: REVISION,
      today: "2026-12-21", writesAllowed: false, control: null, run,
    },
    route: "plan-gardener-shards", body: { dispatch: DISPATCH }, result: PlanGardenerShardsResultSchema, timeoutMs: 30_000,
  }).then(() => null, (error: unknown) => error);

  expect(owner).toBeInstanceOf(GardenerTaskError);
  expect((owner as GardenerTaskError).code).toBe("INPUT");
  const evidence = createServerEvidenceSchema(z.never()).parse(
    JSON.parse(await readFile(join(root, DIRECTORY, serverEvidenceFilename("gardener")), "utf8")),
  );
  expect(evidence).toMatchObject({ startup: "failed", error_code: "INPUT", identity: null });
  // Neither the address it was told nor the committed one is served.
  for (const closed of [port, told]) {
    await expect(fetch(`http://127.0.0.1:${closed}${HEALTH_PATH}`, { signal: AbortSignal.timeout(committed.supervision.forced_exit_timeout_ms) }))
      .rejects.toBeInstanceOf(Error);
  }
}, 300_000);
