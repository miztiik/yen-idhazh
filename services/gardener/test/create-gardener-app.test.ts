/** Does a Gardener process serving a long-running route let that route, and only that route, hold its connection past the listener's idle timeout, and only when it asks? */
import { afterEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { z } from "zod";
import { createGardenerApp } from "../src/create-gardener-app";
import { GARDENER_LEASE_BYTES, GARDENER_LEASE_HEADER, GARDENER_ROUTES } from "../src/declare-gardener-protocol";
import type { GardenerRouteImplementation } from "../src/declare-gardener-route";
import { readGardenerServiceSettings } from "../src/read-gardener-service-settings";
import { readGardenerApiIdentity } from "../src/read-gardener-startup";
import { buildPlanStartup, findFreePort, REPOSITORY_ROOT } from "./build-gardener-service";

const PLAN_PATH = GARDENER_ROUTES["plan-gardener-shards"].path;
const lease = () => randomBytes(GARDENER_LEASE_BYTES).toString("hex");

type Probe = Readonly<{ longRunning: boolean; holdsOpen: boolean; workMs: number }>;

// A route of this probe's kind: it works quietly for a while, and holds the connection open first only when it is
// told to. The route is the input of the app under test, which does not look inside it. `asked` counts the requests
// that reached it.
function probeRoute(probe: Probe): GardenerRouteImplementation & { readonly asked: () => number } {
  let asked = 0;
  return {
    request: z.strictObject({}),
    result: z.strictObject({ worked: z.literal(true) }),
    longRunning: probe.longRunning,
    async answer(_body, { holdOpen }) {
      asked += 1;
      if (probe.holdsOpen) holdOpen();
      await Bun.sleep(probe.workMs);
      return { worked: true };
    },
    asked: () => asked,
  };
}

const settings = await readGardenerServiceSettings(REPOSITORY_ROOT);

describe("what the app tells the listener when a route holds its connection open", () => {
  // The app is called as the listener calls it, with the one binding that opts a request out of the idle timeout recorded.
  async function callWith(route: GardenerRouteImplementation, changes: { lease?: string; path?: string } = {}) {
    const startup = buildPlanStartup();
    const secret = lease();
    const app = createGardenerApp({ root: REPOSITORY_ROOT, startup, lease: secret, settings, routes: { "plan-gardener-shards": route } });
    const optedOut: string[] = [];
    const request = new Request(`http://127.0.0.1:${startup.server.port}${changes.path ?? PLAN_PATH}`, {
      method: "POST", body: "{}", headers: { host: `127.0.0.1:${startup.server.port}`, "Content-Type": "application/json", [GARDENER_LEASE_HEADER]: changes.lease ?? secret },
    });
    const response = await app.fetch(request, { disableIdleTimeout: () => { optedOut.push("this request"); } });
    return { mode: app.idleTimeoutMode, response, optedOut };
  }

  test("a long-running route that holds its connection open opts its own request out, once, and the process is told to expect that", async () => {
    const called = await callWith(probeRoute({ longRunning: true, holdsOpen: true, workMs: 10 }));

    expect(called.mode).toBe("per_request_opt_out");
    expect(called.optedOut).toEqual(["this request"]);
    expect(await called.response.json()).toEqual({ worked: true });
  });

  test("a long-running route that never asks leaves its request under the listener's timeout", async () => {
    const called = await callWith(probeRoute({ longRunning: true, holdsOpen: false, workMs: 10 }));

    expect(called.mode).toBe("per_request_opt_out");
    expect(called.optedOut).toEqual([]);
    expect(called.response.status).toBe(200);
  });

  test("a process that serves no long-running route keeps the timeout for every request, whether the route says nothing or says it is not", async () => {
    const { longRunning: _says, ...saysNothing } = probeRoute({ longRunning: true, holdsOpen: false, workMs: 10 });

    for (const route of [saysNothing, probeRoute({ longRunning: false, holdsOpen: false, workMs: 10 })]) {
      const called = await callWith(route);

      expect(called.mode).toBe("bounded");
      expect(called.optedOut).toEqual([]);
    }
  });

  test("a route that does not say it is long running cannot hold a connection open: asking raises, it is not a quiet no-op", async () => {
    await expect(callWith(probeRoute({ longRunning: false, holdsOpen: true, workMs: 10 }))).rejects.toThrow("only when it says it is long running");
  });

  test("a long-running route its role is not served does not change the role's mode", () => {
    const app = createGardenerApp({
      root: REPOSITORY_ROOT, startup: buildPlanStartup(), lease: lease(), settings,
      routes: { "run-gardener-shard": probeRoute({ longRunning: true, holdsOpen: true, workMs: 10 }) },
    });

    expect(app.idleTimeoutMode).toBe("bounded");
  });

  test("a request turned away before a command is taken never reaches the route, so it cannot opt itself out", async () => {
    const route = probeRoute({ longRunning: true, holdsOpen: true, workMs: 10 });

    const wrongLease = await callWith(route, { lease: "0".repeat(GARDENER_LEASE_BYTES * 2) });
    const otherPath = await callWith(route, { path: GARDENER_ROUTES["run-gardener-shard"].path });

    expect([wrongLease.response.status, otherPath.response.status]).toEqual([403, 404]);
    expect([wrongLease.optedOut, otherPath.optedOut, route.asked()]).toEqual([[], [], 0]);
  });
});

describe("a real listener whose idle timeout is shorter than the work", () => {
  const stops: (() => Promise<void>)[] = [];
  afterEach(async () => {
    await Promise.all(stops.splice(0).map(stop => stop()));
  });

  test("answers a long-running route that holds its connection open, after the idle timeout has passed", async () => {
    // Bun counts its idle timeout in steps of about four seconds, so one second is cut after four, and this works for longer.
    const server = {
      hostname: "127.0.0.1" as const, port: await findFreePort(), idle_timeout_seconds: 1,
      supervision: { readiness_timeout_ms: 30_000, shutdown_timeout_ms: 10_000, forced_exit_timeout_ms: 5_000 },
    };
    const startup = buildPlanStartup({ server });
    const secret = lease();
    // As the child serves it: the shared host's application around the Gardener's own.
    const listener = await serveApiApp(server, createApiApp({
      identity: readGardenerApiIdentity(startup, process.pid), writeEvent: () => {},
      create: () => createGardenerApp({
        root: REPOSITORY_ROOT, startup, lease: secret, settings, routes: { "plan-gardener-shards": probeRoute({ longRunning: true, holdsOpen: true, workMs: 5_000 }) },
      }),
    }));
    stops.push(() => listener.stop(true));

    const response = await fetch(`http://127.0.0.1:${listener.port}${PLAN_PATH}`, {
      method: "POST", headers: { [GARDENER_LEASE_HEADER]: secret, "Content-Type": "application/json" }, body: "{}", signal: AbortSignal.timeout(30_000),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ worked: true });
  }, 60_000);
});
