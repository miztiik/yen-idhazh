/** Does a role serve exactly the routes it lists that this build implements, with no route listed for two roles? */
import { describe, expect, test } from "bun:test";
import { planGardenerShardsRoute } from "../src/answer-plan-gardener-shards";
import { GARDENER_ROLE_ROUTES, GARDENER_ROLES, GARDENER_ROUTES } from "../src/declare-gardener-protocol";
import type { GardenerCommandRoute } from "../src/declare-gardener-protocol";
import { loadRoutesOfRole, selectServedRoutes } from "../src/declare-gardener-route";
import type { GardenerRouteLoaders } from "../src/declare-gardener-route";

const COMMAND_ROUTES = (Object.keys(GARDENER_ROUTES) as (keyof typeof GARDENER_ROUTES)[])
  .filter((name): name is GardenerCommandRoute => name !== "get-gardener-health" && name !== "get-gardener-schema");

describe("which routes a role may be served", () => {
  test("every declared command route is listed for exactly one role, so no job's process can reach another job's work", () => {
    const owners = COMMAND_ROUTES.map(route => [route, GARDENER_ROLES.filter(role => GARDENER_ROLE_ROUTES[role].includes(route))] as const);

    expect(owners.filter(([, roles]) => roles.length !== 1)).toEqual([]);
    expect(owners.length).toBeGreaterThan(0);
  });

  test("the plan role is served the plan route when this build implements it", () => {
    expect([...selectServedRoutes("plan", { "plan-gardener-shards": planGardenerShardsRoute }).keys()]).toEqual(["plan-gardener-shards"]);
  });

  test("a declared route with no implementation is served to no role, and an implemented route to no other role", () => {
    for (const role of GARDENER_ROLES) {
      expect(selectServedRoutes(role, {}).size).toBe(0);
      if (role !== "plan") expect(selectServedRoutes(role, { "plan-gardener-shards": planGardenerShardsRoute }).size).toBe(0);
    }
  });
});

describe("which routes a role loads", () => {
  // A loader for every declared command route, each saying when it is called.
  const recordedLoaders = (called: string[]): GardenerRouteLoaders => Object.fromEntries(COMMAND_ROUTES.map(name => [name, async () => {
    called.push(name);
    return planGardenerShardsRoute;
  }]));

  test("a role loads the routes it is served and no other route, so a process never resolves another job's modules", async () => {
    for (const role of GARDENER_ROLES) {
      const called: string[] = [];

      const routes = await loadRoutesOfRole(role, recordedLoaders(called));

      expect(called).toEqual([...GARDENER_ROLE_ROUTES[role]]);
      expect(Object.keys(routes)).toEqual([...GARDENER_ROLE_ROUTES[role]]);
    }
  });

  test("a route its role lists that has no loader is not served, and a loader nothing lists is never called", async () => {
    const called: string[] = [];
    const { "plan-gardener-shards": _plan, ...others } = recordedLoaders(called);

    expect(await loadRoutesOfRole("plan", others)).toEqual({});
    expect(called).toEqual([]);
  });
});
