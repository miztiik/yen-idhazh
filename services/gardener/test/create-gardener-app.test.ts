/** Does a Gardener process serving a long-running route let that route, and only that route, hold its connection past the listener's idle timeout, and only when it asks? */
import { describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { createGardenerApp } from "../src/create-gardener-app";
import { GARDENER_LEASE_BYTES, GARDENER_LEASE_HEADER, GARDENER_ROUTES } from "../src/declare-gardener-protocol";
import type { GardenerRouteImplementation } from "../src/declare-gardener-route";
import { readGardenerServiceSettings } from "../src/read-gardener-service-settings";
import { buildPlanStartup, REPOSITORY_ROOT } from "./build-gardener-service";

const PLAN_PATH = GARDENER_ROUTES["plan-gardener-shards"].path;
const lease = () => randomBytes(GARDENER_LEASE_BYTES).toString("hex");

type Probe = Readonly<{ longRunning: boolean; holdsOpen: boolean }>;

// A route of this probe's kind: it answers at once, and holds the connection open first only when it is told to.
// The route is the input of the app under test, which does not look inside it.
function probeRoute(probe: Probe): GardenerRouteImplementation & { readonly asked: () => number } {
  let asked = 0;
  return {
    request: z.strictObject({}),
    result: z.strictObject({ worked: z.literal(true) }),
    longRunning: probe.longRunning,
    async answer(_body, { holdOpen }) {
      asked += 1;
      if (probe.holdsOpen) holdOpen();
      return { worked: true };
    },
    asked: () => asked,
  };
}

const settings = await readGardenerServiceSettings(REPOSITORY_ROOT);

describe("what the app tells the listener when a route holds its connection open", () => {
  // The app is called as the listener calls it, with the one binding that opts a request out of the idle timeout recorded.
  async function callWith(route: GardenerRouteImplementation, request: { lease?: string; path?: string } = {}) {
    const startup = buildPlanStartup();
    const secret = lease();
    const app = createGardenerApp({ root: REPOSITORY_ROOT, startup, lease: secret, settings, routes: { "plan-gardener-shards": route } });
    const optedOut: string[] = [];
    const response = await app.fetch(new Request(`http://127.0.0.1:${startup.server.port}${request.path ?? PLAN_PATH}`, {
      method: "POST", body: "{}", headers: { host: `127.0.0.1:${startup.server.port}`, "Content-Type": "application/json", [GARDENER_LEASE_HEADER]: request.lease ?? secret },
    }), { disableIdleTimeout: () => { optedOut.push("this request"); } });
    return { mode: app.idleTimeoutMode, response, optedOut };
  }

  test("a long-running route that holds its connection open opts its own request out, once, and the process is told to expect that", async () => {
    const called = await callWith(probeRoute({ longRunning: true, holdsOpen: true }));

    expect(called.mode).toBe("per_request_opt_out");
    expect(called.optedOut).toEqual(["this request"]);
    expect(await called.response.json()).toEqual({ worked: true });
  });

  test("a long-running route that never asks leaves its request under the listener's timeout", async () => {
    const called = await callWith(probeRoute({ longRunning: true, holdsOpen: false }));

    expect(called.mode).toBe("per_request_opt_out");
    expect(called.optedOut).toEqual([]);
    expect(called.response.status).toBe(200);
  });

  test("a process that serves no long-running route keeps the timeout for every request, whether the route says nothing or says it is not", async () => {
    const { longRunning: _says, ...saysNothing } = probeRoute({ longRunning: true, holdsOpen: false });

    for (const route of [saysNothing, probeRoute({ longRunning: false, holdsOpen: false })]) {
      const called = await callWith(route);

      expect(called.mode).toBe("bounded");
      expect(called.optedOut).toEqual([]);
    }
  });

  test("a route that does not say it is long running cannot hold a connection open: asking raises, it is not a quiet no-op", async () => {
    await expect(callWith(probeRoute({ longRunning: false, holdsOpen: true }))).rejects.toThrow("only when it says it is long running");
  });

  test("a long-running route its role is not served does not change the role's mode", () => {
    const app = createGardenerApp({
      root: REPOSITORY_ROOT, startup: buildPlanStartup(), lease: lease(), settings,
      routes: { "run-gardener-shard": probeRoute({ longRunning: true, holdsOpen: true }) },
    });

    expect(app.idleTimeoutMode).toBe("bounded");
  });

  test("a request turned away before a command is taken never reaches the route, so it cannot opt itself out", async () => {
    const route = probeRoute({ longRunning: true, holdsOpen: true });

    const wrongLease = await callWith(route, { lease: "0".repeat(GARDENER_LEASE_BYTES * 2) });
    const otherPath = await callWith(route, { path: GARDENER_ROUTES["run-gardener-shard"].path });

    expect([wrongLease.response.status, otherPath.response.status]).toEqual([403, 404]);
    expect([wrongLease.optedOut, otherPath.optedOut, route.asked()]).toEqual([[], [], 0]);
  });
});
