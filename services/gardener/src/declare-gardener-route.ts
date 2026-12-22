/** What does a route module hand the Gardener app, and which of those routes does one role serve? */
import type { z } from "zod";
import { GARDENER_ROLE_ROUTES } from "./declare-gardener-protocol";
import type { GardenerCommandRoute, GardenerRole } from "./declare-gardener-protocol";
import type { GardenerStartup } from "./read-gardener-startup";

export type GardenerRouteContext = {
  // The checkout the process was started in. Every committed file a route reads is under it.
  readonly root: string;
  readonly startup: GardenerStartup;
  // Aborts when the owner's request does: the owner stopped waiting, or was told to stop.
  readonly signal: AbortSignal;
  // Called once, by a route that says it is `longRunning`, just before work that will outlast the listener's idle
  // timeout: it stops the listener cutting the connection while the route works without a byte to send. A route that
  // does not say so gets a function that raises, so a route cannot hold a connection open by accident.
  readonly holdOpen: () => void;
};

export type GardenerRouteImplementation = {
  // The body a POST command carries. A GET command carries none, and its route declares none.
  readonly request?: z.ZodType;
  readonly result: z.ZodType;
  // True when the route can work longer than the listener's idle timeout, which is the committed
  // `idle_timeout_seconds`. A process that serves such a route lets it hold its own connection open; a process that
  // serves none keeps the timeout for every request.
  readonly longRunning?: boolean;
  // The route judges the body itself, and answers one that breaks its contract with an INPUT refusal; the app
  // only bounds and reads it. A GET command's body is undefined. A reply is the route's result or a refusal.
  readonly answer: (body: unknown, context: GardenerRouteContext) => Promise<unknown>;
};

// The routes this build implements. A route that is declared but has no entry here is not served.
export type GardenerRoutes = Partial<Record<GardenerCommandRoute, GardenerRouteImplementation>>;

// The same routes, each as the way to load it. A route's module brings in the packages its work needs, and a process
// started for one job has no reason to resolve another job's, so it loads only the routes its role is served.
export type GardenerRouteLoaders = Partial<Record<GardenerCommandRoute, () => Promise<GardenerRouteImplementation>>>;

/** The command routes a process started for `role` serves: the role's own, and only those that exist. */
export function selectServedRoutes(
  role: GardenerRole, routes: GardenerRoutes,
): ReadonlyMap<GardenerCommandRoute, GardenerRouteImplementation> {
  const served = new Map<GardenerCommandRoute, GardenerRouteImplementation>();
  for (const name of GARDENER_ROLE_ROUTES[role]) {
    const implementation = routes[name];
    if (implementation !== undefined) served.set(name, implementation);
  }
  return served;
}

/** The implementations of the routes `role` is served, each loaded here and no other route's. */
export async function loadRoutesOfRole(role: GardenerRole, loaders: GardenerRouteLoaders): Promise<GardenerRoutes> {
  const routes: GardenerRoutes = {};
  for (const name of GARDENER_ROLE_ROUTES[role]) {
    const load = loaders[name];
    if (load !== undefined) routes[name] = await load();
  }
  return routes;
}
