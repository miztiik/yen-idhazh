/** Does a role load the routes it is served, and only those, so a process started for one job brings in nothing of another's? */
import { describe, expect, test } from "bun:test";
import { GARDENER_ROLE_ROUTES, GARDENER_ROLES } from "../src/declare-gardener-protocol";
import { loadGardenerRoutes } from "../src/load-gardener-routes";

describe("the routes a role loads", () => {
  test("are the implemented routes of the role's own list, and no route of another job", async () => {
    expect(Object.keys(await loadGardenerRoutes("plan"))).toEqual(["plan-gardener-shards"]);
    expect(Object.keys(await loadGardenerRoutes("publish-fingerprints"))).toEqual(["publish-gardener-fingerprints"]);
  });

  test("are none for a role whose route is declared and not implemented yet", async () => {
    for (const role of GARDENER_ROLES) {
      const loaded = Object.keys(await loadGardenerRoutes(role));
      for (const name of loaded) expect(GARDENER_ROLE_ROUTES[role]).toContain(name as never);
    }
    expect(await loadGardenerRoutes("run-tasks")).toEqual({});
    expect(await loadGardenerRoutes("history-rewrite")).toEqual({});
  });
});
