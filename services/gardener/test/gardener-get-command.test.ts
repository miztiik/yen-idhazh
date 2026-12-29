/** Is a command its route declares as GET taken once with no body, refused when it sends one, and described without a request? */
import { afterEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { request as sendRequest } from "node:http";
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { z } from "zod";
import { createGardenerApp } from "../src/create-gardener-app";
import {
  GARDENER_LEASE_BYTES, GARDENER_LEASE_HEADER, GARDENER_ROUTES, GARDENER_SCHEMA_VERSION, GardenerRefusalSchema,
} from "../src/declare-gardener-protocol";
import type { GardenerRouteImplementation } from "../src/declare-gardener-route";
import { readGardenerServiceSettings } from "../src/read-gardener-service-settings";
import { readGardenerApiIdentity } from "../src/read-gardener-startup";
import { buildHistoryCheckStartup, findFreePort, REPOSITORY_ROOT } from "./build-gardener-service";

const PATH = GARDENER_ROUTES["get-main-history-squash-due"].path;
const settings = await readGardenerServiceSettings(REPOSITORY_ROOT);
const REFUSED = { version: GARDENER_SCHEMA_VERSION, status: "refused", code: "INPUT" } as const;

// A GET command's route: it declares no request, and records what it was handed. The route is the input of the app
// under test, which does not look inside it.
function probeRoute(handed: unknown[]): GardenerRouteImplementation {
  return {
    result: z.strictObject({ worked: z.literal(true) }),
    async answer(body) {
      handed.push(body);
      return { worked: true };
    },
  };
}

describe("a GET command", () => {
  function buildApp() {
    const startup = buildHistoryCheckStartup();
    const lease = randomBytes(GARDENER_LEASE_BYTES).toString("hex");
    const handed: unknown[] = [];
    const app = createGardenerApp({ root: REPOSITORY_ROOT, startup, lease, settings, routes: { "get-main-history-squash-due": probeRoute(handed) } });
    const host = `127.0.0.1:${startup.server.port}`;
    const call = (headers: Record<string, string> = {}, path: string = PATH, method = "GET") => app.fetch(new Request(`http://${host}${path}`, {
      method, headers: { host, [GARDENER_LEASE_HEADER]: lease, ...headers },
    }));
    return { handed, call };
  }

  test.each([
    ["a length", { "Content-Length": "2" }],
    ["a transfer encoding", { "Transfer-Encoding": "chunked" }],
  ])("that announces a body by %s is turned away, and the command stays unused", async (_name, headers) => {
    const { handed, call } = buildApp();

    const refused = await call(headers);

    expect(refused.status).toBe(422);
    expect(GardenerRefusalSchema.parse(await refused.json())).toEqual(REFUSED);
    expect(handed).toEqual([]);
    expect((await call()).status).toBe(200);
  });

  test("with no body is taken once, handed to its route with none, and answered", async () => {
    const { handed, call } = buildApp();

    const answered = await call({ "Content-Length": "0" });

    expect(answered.status).toBe(200);
    expect(await answered.json()).toEqual({ worked: true });
    expect(handed).toEqual([undefined]);
    expect((await call()).status).toBe(409);
  });

  test("is asked for with GET and no other method", async () => {
    const { handed, call } = buildApp();

    const refused = await call({}, PATH, "POST");

    expect([refused.status, refused.headers.get("allow")]).toEqual([405, "GET"]);
    expect(handed).toEqual([]);
  });

  test("is described as a GET operation with no request body, which is never refused as too large", async () => {
    const { call } = buildApp();

    const schema = await (await call({}, GARDENER_ROUTES["get-gardener-schema"].path)).json() as {
      paths: Record<string, Record<string, { requestBody?: unknown; responses: Record<string, unknown> }>>;
      components: { schemas: Record<string, unknown> };
    };

    expect(Object.keys(schema.paths[PATH]!)).toEqual(["get"]);
    expect(schema.paths[PATH]!.get!.requestBody).toBeUndefined();
    expect(Object.keys(schema.paths[PATH]!.get!.responses)).not.toContain("413");
    expect(Object.keys(schema.paths[PATH]!.get!.responses)).toEqual(expect.arrayContaining(["200", "403", "409", "422"]));
    expect(Object.keys(schema.components.schemas).sort()).toEqual(["GardenerHealth", "GardenerRefusal", "GetMainHistorySquashDueResult"]);
  });
});

describe("a real listener, which hands a GET an empty body whatever it sends", () => {
  const stops: (() => Promise<void>)[] = [];
  afterEach(async () => {
    await Promise.all(stops.splice(0).map(stop => stop()));
  });

  test("still turns away a GET that sends a body, and takes the one without", async () => {
    const server = {
      hostname: "127.0.0.1" as const, port: await findFreePort(), idle_timeout_seconds: 30,
      supervision: { readiness_timeout_ms: 30_000, shutdown_timeout_ms: 10_000, forced_exit_timeout_ms: 5_000 },
    };
    const startup = buildHistoryCheckStartup({ server });
    const lease = randomBytes(GARDENER_LEASE_BYTES).toString("hex");
    const handed: unknown[] = [];
    const listener = await serveApiApp(server, createApiApp({
      identity: readGardenerApiIdentity(startup, process.pid), writeEvent: () => {},
      create: () => createGardenerApp({ root: REPOSITORY_ROOT, startup, lease, settings, routes: { "get-main-history-squash-due": probeRoute(handed) } }),
    }));
    stops.push(() => listener.stop(true));

    // fetch refuses to send a body with a GET, so it is sent with the client that will.
    const sent = await new Promise<number>((resolve, reject) => {
      const outgoing = sendRequest({
        host: "127.0.0.1", port: listener.port, path: PATH, method: "GET",
        headers: { [GARDENER_LEASE_HEADER]: lease, "Content-Type": "application/json", "Content-Length": "2" },
      }, response => {
        response.resume();
        response.on("end", () => resolve(response.statusCode ?? 0));
      });
      outgoing.on("error", reject);
      outgoing.end("{}");
    });
    const get = () => fetch(`http://127.0.0.1:${listener.port}${PATH}`, { headers: { [GARDENER_LEASE_HEADER]: lease }, signal: AbortSignal.timeout(30_000) });

    expect(sent).toBe(422);
    expect(handed).toEqual([]);
    expect((await get()).status).toBe(200);
    expect((await get()).status).toBe(409);
    expect(handed).toEqual([undefined]);
  }, 60_000);
});
