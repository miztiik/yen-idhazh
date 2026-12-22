/** Which implementation does each route that one role is served load, and when? */
import { GARDENER_ROLE_ROUTES } from "./declare-gardener-protocol";
import type { GardenerCommandRoute, GardenerRole } from "./declare-gardener-protocol";
import type { GardenerRouteImplementation, GardenerRoutes } from "./declare-gardener-route";

// The routes this build implements, each one's module imported only for the role that is served it. A child never loads what
// another job's route brings with it, such as the delivery package or the ledger writer, and a route with no entry here is
// not served to any role even when the protocol declares it.
const LOADERS: Readonly<Partial<Record<GardenerCommandRoute, () => Promise<GardenerRouteImplementation>>>> = {
  "plan-gardener-shards": async () => (await import("./answer-plan-gardener-shards")).planGardenerShardsRoute,
  "publish-gardener-fingerprints": async () => (await import("./answer-publish-gardener-fingerprints")).publishGardenerFingerprintsRoute,
};

/** The implementations of the routes `role` serves, and no others. */
export async function loadGardenerRoutes(role: GardenerRole): Promise<GardenerRoutes> {
  const routes: Partial<Record<GardenerCommandRoute, GardenerRouteImplementation>> = {};
  for (const name of GARDENER_ROLE_ROUTES[role]) {
    const load = LOADERS[name];
    if (load !== undefined) routes[name] = await load();
  }
  return routes;
}
