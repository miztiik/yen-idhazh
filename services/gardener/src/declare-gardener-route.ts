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
};

export type GardenerRouteImplementation = {
  readonly request: z.ZodType;
  readonly result: z.ZodType;
  // The route judges the body itself, and answers one that breaks its contract with an INPUT refusal; the app
  // only bounds and reads it. A reply is the route's result or a refusal.
  readonly answer: (body: unknown, context: GardenerRouteContext) => Promise<unknown>;
};

// The routes this build implements. A route that is declared but has no entry here is not served.
export type GardenerRoutes = Partial<Record<GardenerCommandRoute, GardenerRouteImplementation>>;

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
