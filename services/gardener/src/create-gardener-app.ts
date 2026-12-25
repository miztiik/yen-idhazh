/** Admit at most one leased command to the one role a Gardener process was started for. */
import { timingSafeEqual } from "node:crypto";
import { writeTraceContext } from "@idhazh/common-contracts";
import type { ApiApplication } from "@idhazh/serve-pipeline-apis/app";
import { CommandBodyError, readOperatorCommand } from "@idhazh/serve-pipeline-apis/operator-command";
import { apiOrigin } from "@idhazh/serve-pipeline-apis/settings";
import { createRouteContext } from "./create-route-context";
import { writeGardenerDiagnostic } from "./declare-gardener-diagnostics";
import {
  createGardenerRefusal, GARDENER_LEASE_HEADER, GARDENER_ROUTES, GARDENER_SCHEMA_VERSION, gardenerRefusalStatus,
  GardenerHealthSchema, GardenerRefusalSchema,
} from "./declare-gardener-protocol";
import type { GardenerRefusal } from "./declare-gardener-protocol";
import { selectServedRoutes } from "./declare-gardener-route";
import type { GardenerRouteImplementation, GardenerRoutes } from "./declare-gardener-route";
import { describeGardenerRoutes } from "./describe-gardener-routes";
import type { GardenerServiceSettings } from "./read-gardener-service-settings";
import type { GardenerStartup } from "./read-gardener-startup";

const HEALTH_PATH = GARDENER_ROUTES["get-gardener-health"].path;
const SCHEMA_PATH = GARDENER_ROUTES["get-gardener-schema"].path;

function refuseToHoldOpen(): never {
  throw new Error("A route holds a connection open only when it says it is long running");
}

// Bun's server hands a GET an empty body whatever it sends, so only its headers can show that it sends one.
function announcesBody(request: Request): boolean {
  const length = request.headers.get("content-length");
  return request.headers.has("transfer-encoding") || (length !== null && length !== "0");
}

export function createGardenerApp(input: {
  root: string; startup: GardenerStartup; lease: string; settings: GardenerServiceSettings; routes: GardenerRoutes;
}): ApiApplication {
  const { root, startup, settings } = input;
  const lease = Buffer.from(input.lease, "ascii");
  const host = new URL(apiOrigin(startup.server)).host;
  const served = selectServedRoutes(startup.role, input.routes);
  const schema = JSON.stringify(describeGardenerRoutes(startup.role, served));
  if (Buffer.byteLength(schema) > settings.max_response_bytes) throw new Error("Gardener schema exceeds its response bound");
  const commands = new Map<string, { readonly method: string; readonly implementation: GardenerRouteImplementation }>(
    [...served].map(([name, implementation]) =>
      [GARDENER_ROUTES[name].path, { method: GARDENER_ROUTES[name].method, implementation }] as const),
  );
  // Every path this process answers, with the one method it answers to. Any other path is a 404.
  const methods = new Map<string, string>([
    [HEALTH_PATH, "GET"], [SCHEMA_PATH, "GET"], ...[...commands].map(([path, { method }]) => [path, method] as const),
  ]);
  let reading = false;
  let accepted = false;
  // A process that serves a route which can outlast the listener's idle timeout lets that route's requests opt out of
  // it, one request at a time. A process that serves none keeps the timeout for every request: a plan is a read of
  // a few small files, so a connection that goes quiet for the whole timeout is not one to wait for.
  const longRunning = [...served.values()].some(route => route.longRunning === true);
  return {
    maxRequestBodyBytes: settings.max_request_bytes,
    idleTimeoutMode: longRunning ? "per_request_opt_out" : "bounded",
    async fetch(request, bindings) {
      const context = createRouteContext(request.headers, startup.run.context);
      const headers = { "Cache-Control": "no-store", "Content-Type": "application/json", ...writeTraceContext(context) };
      function respond(refusal: GardenerRefusal, status: number, extra?: Record<string, string>) {
        writeGardenerDiagnostic(`GARDENER_REFUSED_${refusal.code}`);
        return Response.json(refusal, { status, headers: { ...headers, ...extra } });
      }
      // A request the process turns away before any route runs is INPUT whatever its status says.
      const refuse = (status: number, extra?: Record<string, string>) => respond(createGardenerRefusal("INPUT"), status, extra);

      const supplied = Buffer.from(request.headers.get(GARDENER_LEASE_HEADER) ?? "");
      if (request.headers.get("host") !== host || request.headers.has("origin")
        || supplied.length !== lease.length || !timingSafeEqual(lease, supplied)) return refuse(403);
      const url = new URL(request.url);
      const method = methods.get(url.pathname);
      if (method === undefined || url.search !== "") return refuse(404);
      if (request.method !== method) return refuse(405, { Allow: method });
      if (url.pathname === SCHEMA_PATH) return new Response(schema, { headers });
      if (url.pathname === HEALTH_PATH) {
        return Response.json(GardenerHealthSchema.parse({
          version: GARDENER_SCHEMA_VERSION, status: "ready", role: startup.role, pid: process.pid, command_accepted: accepted,
        }), { headers });
      }
      const command = commands.get(url.pathname);
      if (command === undefined) return refuse(404);
      if (reading || accepted) return refuse(409);

      let body: unknown;
      if (command.method === "GET") {
        // A GET command is taken without a body: one that sends a body is turned away and the command stays unused.
        if (announcesBody(request)) return refuse(422);
      } else {
        reading = true;
        try {
          body = await readOperatorCommand(request, settings.max_request_bytes, {
            ms: settings.body_timeout_ms,
            onCleanupError: () => writeGardenerDiagnostic("GARDENER_BODY_CLEANUP_FAILED"),
          });
        } catch (error) {
          if (error instanceof CommandBodyError) return refuse(error.status === 413 ? 413 : 422);
          if (error instanceof SyntaxError) return refuse(422);
          throw error;
        } finally {
          reading = false;
        }
      }
      // A command that got this far, whatever its body says, is the one command this process takes.
      accepted = true;

      const outcome = await command.implementation.answer(body, {
        root, startup, signal: request.signal,
        holdOpen: command.implementation.longRunning === true ? () => bindings?.disableIdleTimeout?.() : refuseToHoldOpen,
      });
      const refusal = GardenerRefusalSchema.safeParse(outcome);
      if (refusal.success) return respond(refusal.data, gardenerRefusalStatus(refusal.data.code));
      const encoded = Buffer.from(JSON.stringify(command.implementation.result.parse(outcome)));
      if (encoded.byteLength > settings.max_response_bytes) throw new Error("Gardener reply exceeds its response bound");
      return new Response(encoded, { headers });
    },
    close: async () => {},
  };
}
